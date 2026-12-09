import { newUlid, nowIsoUtc } from '../../core/ids';
import type { DailyRunRecordDto, MarketRunLogDto } from '../../shared/types';
import type { SqliteDatabase } from '../client';

interface DailyRunRow {
  id: string;
  run_date_local: string;
  trigger_source: 'task_scheduler' | 'manual';
  status: DailyRunRecordDto['status'];
  fresh_discovered_count: number;
  fresh_qualified_count: number;
  duplicates_skipped_count: number;
  rejected_count: number;
  drafts_prepared_count: number;
  markets_processed_count: number;
  markets_skipped_count: number;
  website_researched_count?: number;
  contacts_verified_count?: number;
  notification_sent_at?: string | null;
  preset_id?: string | null;
  rejection_breakdown_json: string;
  quota_or_power_notice: string | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
  updated_at: string;
}

interface MarketRunLogJoinedRow {
  id: string;
  daily_run_id: string;
  market_cell_id: string;
  country_code: string;
  city: string;
  category_code: string;
  campaign_id: string | null;
  outcome: 'processed' | 'skipped' | 'failed';
  skip_or_error_reason: string | null;
  raw_found: number;
  fresh_added: number;
  duplicates_skipped: number;
  qualified_count: number;
  started_at: string;
  finished_at: string | null;
}

function parseRejectionBreakdown(raw: string): Record<string, number> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          out[k] = v;
        }
      }
      return out;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

export class DailyRunRepository {
  constructor(private readonly db: SqliteDatabase) {}

  private countAwaitingApprovalDrafts(): number {
    const row = this.db
      .prepare<[], { cnt: number }>(
        "SELECT COUNT(*) as cnt FROM draft WHERE status = 'AWAITING_APPROVAL'",
      )
      .get();
    return row?.cnt ?? 0;
  }

  private mapDailyRunRow(row: DailyRunRow): DailyRunRecordDto {
    return {
      id: row.id,
      runDateLocal: row.run_date_local,
      triggerSource: row.trigger_source,
      status: row.status,
      freshDiscoveredCount: row.fresh_discovered_count,
      freshQualifiedCount: row.fresh_qualified_count,
      duplicatesSkippedCount: row.duplicates_skipped_count,
      rejectedCount: row.rejected_count,
      draftsPreparedCount: row.drafts_prepared_count,
      draftsAwaitingApprovalCount: this.countAwaitingApprovalDrafts(),
      marketsProcessedCount: row.markets_processed_count,
      marketsSkippedCount: row.markets_skipped_count,
      websiteResearchedCount: row.website_researched_count ?? 0,
      contactsVerifiedCount: row.contacts_verified_count ?? 0,
      notificationSentAt: row.notification_sent_at ?? null,
      presetId: row.preset_id ?? null,
      rejectionBreakdown: parseRejectionBreakdown(row.rejection_breakdown_json),
      quotaOrPowerNotice: row.quota_or_power_notice,
      errorMessage: row.error_message,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      updatedAt: row.updated_at,
    };
  }

  getRunById(id: string): DailyRunRecordDto | null {
    const row = this.db
      .prepare<[string], DailyRunRow>('SELECT * FROM daily_run WHERE id = ?')
      .get(id);
    return row ? this.mapDailyRunRow(row) : null;
  }

  getRunByDateLocal(runDateLocal: string): DailyRunRecordDto | null {
    const row = this.db
      .prepare<[string], DailyRunRow>('SELECT * FROM daily_run WHERE run_date_local = ?')
      .get(runDateLocal);
    return row ? this.mapDailyRunRow(row) : null;
  }

  getLatestRun(): DailyRunRecordDto | null {
    const row = this.db
      .prepare<[], DailyRunRow>('SELECT * FROM daily_run ORDER BY started_at DESC LIMIT 1')
      .get();
    return row ? this.mapDailyRunRow(row) : null;
  }

  createOrResumeRun(input: {
    runDateLocal: string;
    triggerSource: 'task_scheduler' | 'manual';
    allowRetryFailedOrPartial?: boolean;
  }): { action: 'created' | 'resume' | 'already_completed' | 'already_running'; run: DailyRunRecordDto } {
    const tx = this.db.transaction(() => {
      const existing = this.getRunByDateLocal(input.runDateLocal);
      if (existing) {
        if (existing.status === 'completed') {
          return { action: 'already_completed' as const, run: existing };
        }
        if (
          existing.status === 'running' ||
          existing.status === 'awaiting_drafts' ||
          existing.status === 'queued'
        ) {
          return { action: 'already_running' as const, run: existing };
        }
        if (existing.status === 'paused_resource') {
          const now = nowIsoUtc();
          this.db
            .prepare("UPDATE daily_run SET status = 'running', updated_at = ? WHERE id = ?")
            .run(now, existing.id);
          return { action: 'resume' as const, run: this.getRunById(existing.id)! };
        }
        if (
          (existing.status === 'failed' || existing.status === 'partial') &&
          input.allowRetryFailedOrPartial
        ) {
          const now = nowIsoUtc();
          this.db
            .prepare(
              `UPDATE daily_run
               SET status = 'queued', error_message = NULL, finished_at = NULL, updated_at = ?
               WHERE id = ?`,
            )
            .run(now, existing.id);
          return { action: 'resume' as const, run: this.getRunById(existing.id)! };
        }
        return { action: 'already_completed' as const, run: existing };
      }

      const id = newUlid();
      const now = nowIsoUtc();
      this.db
        .prepare(
          `INSERT INTO daily_run (
            id, run_date_local, trigger_source, status,
            fresh_discovered_count, fresh_qualified_count, duplicates_skipped_count,
            rejected_count, drafts_prepared_count, markets_processed_count, markets_skipped_count,
            rejection_breakdown_json, quota_or_power_notice, error_message,
            started_at, finished_at, updated_at
          ) VALUES (?, ?, ?, 'queued', 0, 0, 0, 0, 0, 0, 0, '{}', NULL, NULL, ?, NULL, ?)`,
        )
        .run(id, input.runDateLocal, input.triggerSource, now, now);

      return { action: 'created' as const, run: this.getRunById(id)! };
    });

    return tx();
  }

  private hasMilestone5Columns(): boolean {
    const cols = this.db
      .prepare<[], { name: string }>('PRAGMA table_info(daily_run)')
      .all();
    return cols.some((c) => c.name === 'website_researched_count');
  }

  updateRunPatch(
    dailyRunId: string,
    patch: Partial<{
      status: DailyRunRecordDto['status'];
      draftsPreparedCount: number;
      websiteResearchedCount: number;
      contactsVerifiedCount: number;
      notificationSentAt: string | null;
      presetId: string | null;
      quotaOrPowerNotice: string | null;
      errorMessage: string | null;
      finishedAt: string | null;
    }>,
  ): DailyRunRecordDto {
    const current = this.getRunById(dailyRunId);
    if (!current) {
      throw new Error(`Daily run not found: ${dailyRunId}`);
    }
    const now = nowIsoUtc();
    if (this.hasMilestone5Columns()) {
      this.db
        .prepare(
          `UPDATE daily_run
           SET status = ?,
               drafts_prepared_count = ?,
               website_researched_count = ?,
               contacts_verified_count = ?,
               notification_sent_at = ?,
               preset_id = ?,
               quota_or_power_notice = ?,
               error_message = ?,
               finished_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.status ?? current.status,
          patch.draftsPreparedCount ?? current.draftsPreparedCount,
          patch.websiteResearchedCount ?? current.websiteResearchedCount ?? 0,
          patch.contactsVerifiedCount ?? current.contactsVerifiedCount ?? 0,
          patch.notificationSentAt !== undefined
            ? patch.notificationSentAt
            : (current.notificationSentAt ?? null),
          patch.presetId !== undefined ? patch.presetId : (current.presetId ?? null),
          patch.quotaOrPowerNotice !== undefined ? patch.quotaOrPowerNotice : current.quotaOrPowerNotice,
          patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage,
          patch.finishedAt !== undefined ? patch.finishedAt : current.finishedAt,
          now,
          dailyRunId,
        );
    } else {
      this.db
        .prepare(
          `UPDATE daily_run
           SET status = ?,
               drafts_prepared_count = ?,
               quota_or_power_notice = ?,
               error_message = ?,
               finished_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.status ?? current.status,
          patch.draftsPreparedCount ?? current.draftsPreparedCount,
          patch.quotaOrPowerNotice !== undefined ? patch.quotaOrPowerNotice : current.quotaOrPowerNotice,
          patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage,
          patch.finishedAt !== undefined ? patch.finishedAt : current.finishedAt,
          now,
          dailyRunId,
        );
    }
    return this.getRunById(dailyRunId)!;
  }

  recordMarketLog(input: {
    dailyRunId: string;
    marketCellId: string;
    campaignId?: string | null;
    outcome: 'processed' | 'skipped' | 'failed';
    skipOrErrorReason?: string | null;
    rawFound?: number;
    freshAdded?: number;
    duplicatesSkipped?: number;
    qualifiedCount?: number;
    startedAt?: string;
    finishedAt?: string | null;
  }): void {
    const tx = this.db.transaction(() => {
      const now = nowIsoUtc();
      const id = newUlid();
      this.db
        .prepare(
          `INSERT INTO market_run_log (
            id, daily_run_id, market_cell_id, campaign_id, outcome,
            skip_or_error_reason, raw_found, fresh_added, duplicates_skipped, qualified_count,
            started_at, finished_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(daily_run_id, market_cell_id) DO UPDATE SET
            campaign_id = COALESCE(excluded.campaign_id, market_run_log.campaign_id),
            outcome = excluded.outcome,
            skip_or_error_reason = excluded.skip_or_error_reason,
            raw_found = excluded.raw_found,
            fresh_added = excluded.fresh_added,
            duplicates_skipped = excluded.duplicates_skipped,
            qualified_count = excluded.qualified_count,
            finished_at = excluded.finished_at`,
        )
        .run(
          id,
          input.dailyRunId,
          input.marketCellId,
          input.campaignId ?? null,
          input.outcome,
          input.skipOrErrorReason ?? null,
          input.rawFound ?? 0,
          input.freshAdded ?? 0,
          input.duplicatesSkipped ?? 0,
          input.qualifiedCount ?? 0,
          input.startedAt ?? now,
          input.finishedAt ?? now,
        );

      this.recomputeAggregates(input.dailyRunId);
    });
    tx();
  }

  listMarketLogsForRun(dailyRunId: string): MarketRunLogDto[] {
    const rows = this.db
      .prepare<[string], MarketRunLogJoinedRow>(
        `SELECT l.*, c.country_code, c.city, c.category_code
         FROM market_run_log l
         JOIN market_cell c ON c.id = l.market_cell_id
         WHERE l.daily_run_id = ?
         ORDER BY l.started_at ASC`,
      )
      .all(dailyRunId);

    return rows.map((row) => ({
      id: row.id,
      dailyRunId: row.daily_run_id,
      marketCellId: row.market_cell_id,
      countryCode: row.country_code,
      city: row.city,
      categoryCode: row.category_code,
      campaignId: row.campaign_id,
      outcome: row.outcome,
      skipOrErrorReason: row.skip_or_error_reason,
      rawFound: row.raw_found,
      freshAdded: row.fresh_added,
      duplicatesSkipped: row.duplicates_skipped,
      qualifiedCount: row.qualified_count,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
    }));
  }

  getAttemptedCellIdsForRun(dailyRunId: string): Set<string> {
    const rows = this.db
      .prepare<[string], { market_cell_id: string }>(
        'SELECT market_cell_id FROM market_run_log WHERE daily_run_id = ?',
      )
      .all(dailyRunId);
    return new Set(rows.map((r) => r.market_cell_id));
  }

  /**
   * Records a business evaluation inside `daily_run_lead` using strict first-ever discovery rules.
   * Pre-existing businesses (`isFresh = false`) count solely under `duplicate_skipped` regardless of past qualification.
   */
  recordLeadOutcome(input: {
    dailyRunId: string;
    businessId: string;
    marketCellId: string;
    isFresh: boolean;
    qualificationStatus: 'qualified' | 'rejected' | 'duplicate_skipped' | 'drafted';
    rejectionReason?: string | null;
  }): void {
    const tx = this.db.transaction(() => {
      const normalizedStatus = input.isFresh ? input.qualificationStatus : 'duplicate_skipped';
      const now = nowIsoUtc();
      this.db
        .prepare(
          `INSERT INTO daily_run_lead (
            id, daily_run_id, business_id, market_cell_id, is_fresh,
            qualification_status, rejection_reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(daily_run_id, business_id) DO UPDATE SET
            is_fresh = daily_run_lead.is_fresh,
            qualification_status = CASE
              WHEN daily_run_lead.is_fresh = 0 THEN 'duplicate_skipped'
              ELSE excluded.qualification_status
            END,
            rejection_reason = excluded.rejection_reason`,
        )
        .run(
          newUlid(),
          input.dailyRunId,
          input.businessId,
          input.marketCellId,
          input.isFresh ? 1 : 0,
          normalizedStatus,
          input.rejectionReason ?? null,
          now,
        );

      this.recomputeAggregates(input.dailyRunId);
    });
    tx();
  }

  markLeadsDrafted(dailyRunId: string, businessIds: readonly string[], draftsPreparedTotal: number): void {
    const tx = this.db.transaction(() => {
      if (businessIds.length > 0) {
        const stmt = this.db.prepare(
          `UPDATE daily_run_lead
           SET qualification_status = 'drafted'
           WHERE daily_run_id = ? AND business_id = ? AND is_fresh = 1`,
        );
        for (const bizId of businessIds) {
          stmt.run(dailyRunId, bizId);
        }
      }
      this.updateRunPatch(dailyRunId, { draftsPreparedCount: draftsPreparedTotal });
    });
    tx();
  }

  listTopDraftEligibleFreshBusinessIds(dailyRunId: string, limit: number): string[] {
    const rows = this.db
      .prepare<[string, number], { business_id: string }>(
        `SELECT l.business_id
         FROM daily_run_lead l
         JOIN business b ON b.id = l.business_id
         LEFT JOIN score s ON s.business_id = b.id AND s.is_current = 1
         WHERE l.daily_run_id = ?
           AND l.is_fresh = 1
           AND l.qualification_status = 'qualified'
           AND b.merged_into_id IS NULL
           AND b.do_not_contact = 0
         ORDER BY COALESCE(s.total, 0) DESC, l.created_at ASC
         LIMIT ?`,
      )
      .all(dailyRunId, limit);
    return rows.map((r) => r.business_id);
  }

  private recomputeAggregates(dailyRunId: string): void {
    const leadCounts = this.db
      .prepare<
        [string],
        {
          fresh_discovered: number;
          fresh_qualified: number;
          duplicates_skipped: number;
          rejected_count: number;
        }
      >(
        `SELECT
           COALESCE(SUM(CASE WHEN is_fresh = 1 THEN 1 ELSE 0 END), 0) as fresh_discovered,
           COALESCE(SUM(CASE WHEN is_fresh = 1 AND qualification_status IN ('qualified', 'drafted') THEN 1 ELSE 0 END), 0) as fresh_qualified,
           COALESCE(SUM(CASE WHEN is_fresh = 0 OR qualification_status = 'duplicate_skipped' THEN 1 ELSE 0 END), 0) as duplicates_skipped,
           COALESCE(SUM(CASE WHEN is_fresh = 1 AND qualification_status = 'rejected' THEN 1 ELSE 0 END), 0) as rejected_count
         FROM daily_run_lead
         WHERE daily_run_id = ?`,
      )
      .get(dailyRunId);

    const rejectionRows = this.db
      .prepare<[string], { rejection_reason: string; cnt: number }>(
        `SELECT COALESCE(rejection_reason, 'unspecified') as rejection_reason, COUNT(*) as cnt
         FROM daily_run_lead
         WHERE daily_run_id = ? AND is_fresh = 1 AND qualification_status = 'rejected'
         GROUP BY COALESCE(rejection_reason, 'unspecified')`,
      )
      .all(dailyRunId);

    const breakdown: Record<string, number> = {};
    for (const row of rejectionRows) {
      breakdown[row.rejection_reason] = row.cnt;
    }

    const marketCounts = this.db
      .prepare<[string], { processed: number; skipped: number }>(
        `SELECT
           COALESCE(SUM(CASE WHEN outcome = 'processed' THEN 1 ELSE 0 END), 0) as processed,
           COALESCE(SUM(CASE WHEN outcome = 'skipped' THEN 1 ELSE 0 END), 0) as skipped
         FROM market_run_log
         WHERE daily_run_id = ?`,
      )
      .get(dailyRunId);

    const now = nowIsoUtc();
    this.db
      .prepare(
        `UPDATE daily_run
         SET fresh_discovered_count = ?,
             fresh_qualified_count = ?,
             duplicates_skipped_count = ?,
             rejected_count = ?,
             markets_processed_count = ?,
             markets_skipped_count = ?,
             rejection_breakdown_json = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        leadCounts?.fresh_discovered ?? 0,
        leadCounts?.fresh_qualified ?? 0,
        leadCounts?.duplicates_skipped ?? 0,
        leadCounts?.rejected_count ?? 0,
        marketCounts?.processed ?? 0,
        marketCounts?.skipped ?? 0,
        JSON.stringify(breakdown),
        now,
        dailyRunId,
      );
  }
}
