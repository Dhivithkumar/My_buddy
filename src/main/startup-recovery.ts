import { newUlid, nowIsoUtc } from '../core/ids';
import type { SqliteDatabase } from '../db/client';

export interface StartupRecoverySummary {
  pausedDiscoveryCampaignIds: string[];
  requeuedJobsCount: number;
  pausedDailyRunsCount: number;
}

interface RunningJobRow {
  id: string;
  type: string;
  payload_json: string;
  attempts: number;
  max_attempts: number;
}

interface ActiveRunRow {
  id: string;
  campaign_id: string;
  job_id: string | null;
}

function parseCampaignRunPayload(raw: string): { campaignId?: string; runId?: string } {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      return {
        campaignId: typeof rec.campaignId === 'string' ? rec.campaignId : undefined,
        runId: typeof rec.runId === 'string' ? rec.runId : undefined,
      };
    }
  } catch {
    // ignore malformed payload
  }
  return {};
}

/**
 * Reconciles interrupted background work after an unexpected app close/crash:
 * - Pauses interrupted `campaign_discovery` runs cleanly from their saved checkpoint
 *   so Home -> Continue Previous Search can resume in 1 click without duplicate inserts.
 * - Re-queues interrupted idempotent enrichment/scoring/daily jobs immediately instead of
 *   waiting for worker lease expiry timeouts.
 * - Reconciles orphaned `daily_run` rows still marked `running`.
 */
export function recoverInterruptedStartupState(
  db: SqliteDatabase,
  nowMs: number = Date.now(),
): StartupRecoverySummary {
  const tx = db.transaction((): StartupRecoverySummary => {
    const pausedDiscoveryCampaignIds: string[] = [];
    let requeuedJobsCount = 0;
    let pausedDailyRunsCount = 0;

    const runningJobs = db
      .prepare<[], RunningJobRow>(
        `SELECT id, type, payload_json, attempts, max_attempts
         FROM jobs
         WHERE status = 'running'`,
      )
      .all();

    const cancelJobStmt = db.prepare(
      `UPDATE jobs
       SET status = 'dead',
           lease_owner = NULL,
           lease_expires_at = NULL,
           last_error = ?,
           updated_at = ?
       WHERE id = ?`,
    );

    const requeueJobStmt = db.prepare(
      `UPDATE jobs
       SET status = ?,
           available_at = ?,
           lease_owner = NULL,
           lease_expires_at = NULL,
           last_error = ?,
           updated_at = ?
       WHERE id = ?`,
    );

    const pauseRunByIdStmt = db.prepare(
      `UPDATE discovery_run
       SET state = 'paused',
           last_error = COALESCE(last_error, ?),
           updated_at = ?
       WHERE id = ? AND state IN ('running', 'queued')`,
    );

    const insertEventStmt = db.prepare(
      `INSERT INTO campaign_event (id, campaign_id, level, stage, message, created_at)
       VALUES (?, ?, 'warn', 'recovery', ?, ?)`,
    );

    const nowIso = nowIsoUtc();
    const interruptionNote =
      'Paused after unexpected app close; click Resume Search to continue from your saved checkpoint.';

    for (const job of runningJobs) {
      if (job.type === 'campaign_discovery') {
        cancelJobStmt.run(interruptionNote, nowMs, job.id);
        const { campaignId, runId } = parseCampaignRunPayload(job.payload_json);
        if (runId) {
          const info = pauseRunByIdStmt.run(interruptionNote, nowIso, runId);
          if (info.changes > 0 && campaignId && !pausedDiscoveryCampaignIds.includes(campaignId)) {
            pausedDiscoveryCampaignIds.push(campaignId);
            insertEventStmt.run(newUlid(), campaignId, interruptionNote, nowIso);
          }
        }
        continue;
      }

      const nextStatus = job.attempts < job.max_attempts ? 'queued' : 'dead';
      const msg =
        nextStatus === 'queued'
          ? 'Recovered interrupted task after restart; re-queued.'
          : 'Interrupted task reached max retry attempts.';
      requeueJobStmt.run(nextStatus, nowMs, msg, nowMs, job.id);
      if (nextStatus === 'queued') {
        requeuedJobsCount += 1;
      }
    }

    // Reconcile any orphaned discovery_run still marked running/queued without an active queued/running job
    const orphanedRuns = db
      .prepare<[], ActiveRunRow>(
        `SELECT dr.id, dr.campaign_id, dr.job_id
         FROM discovery_run dr
         WHERE dr.state IN ('running', 'queued')
           AND (
             dr.job_id IS NULL
             OR NOT EXISTS (
               SELECT 1 FROM jobs j
               WHERE j.id = dr.job_id AND j.status IN ('queued', 'running')
             )
           )`,
      )
      .all();

    for (const run of orphanedRuns) {
      const info = pauseRunByIdStmt.run(interruptionNote, nowIso, run.id);
      if (info.changes > 0 && !pausedDiscoveryCampaignIds.includes(run.campaign_id)) {
        pausedDiscoveryCampaignIds.push(run.campaign_id);
        insertEventStmt.run(newUlid(), run.campaign_id, interruptionNote, nowIso);
      }
    }

    // Reconcile any daily_run still marked 'running' when no active daily.lead_drop job exists
    const activeDailyJobRow = db
      .prepare<[], { cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM jobs WHERE type = 'daily.lead_drop' AND status IN ('queued', 'running')`,
      )
      .get();

    if ((activeDailyJobRow?.cnt ?? 0) === 0) {
      const dailyInfo = db
        .prepare(
          `UPDATE daily_run
           SET status = 'paused_resource',
               quota_or_power_notice = 'Daily Lead Drop was interrupted when the app closed; click Run Today''s Drop to resume.',
               updated_at = ?
           WHERE status = 'running'`,
        )
        .run(nowIso);
      pausedDailyRunsCount = dailyInfo.changes;
    }

    return {
      pausedDiscoveryCampaignIds,
      requeuedJobsCount,
      pausedDailyRunsCount,
    };
  });

  return tx();
}
