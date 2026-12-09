import { newUlid, nowIsoUtc } from '../../core/ids';
import type {
  CampaignEventRecord,
  DiscoveryCheckpoint,
  DiscoveryCounters,
  DiscoveryRunRecord,
  DiscoveryRunState,
  DiscoveryStage,
  SourceCoverageStats,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';

export type {
  CampaignEventRecord,
  DiscoveryCheckpoint,
  DiscoveryCounters,
  DiscoveryRunRecord,
  DiscoveryRunState,
  DiscoveryStage,
  SourceCoverageStats,
};

export const INITIAL_CHECKPOINT: DiscoveryCheckpoint = {
  stage: 'validate',
  categoryIndex: 0,
  overtureOffset: 0,
  fsqOffset: 0,
  osmDoneCategories: [],
  wikidataDoneCategories: [],
  overtureStatus: 'pending',
  fsqStatus: 'pending',
  osmStatus: 'pending',
  wikidataStatus: 'pending',
};

export const INITIAL_COUNTERS: DiscoveryCounters = {
  retrieved: 0,
  created: 0,
  duplicates: 0,
  mergeReviews: 0,
  skipped: 0,
  failedRequests: 0,
};

interface RunRow {
  id: string;
  campaign_id: string;
  job_id: string | null;
  state: DiscoveryRunState;
  current_stage: DiscoveryStage;
  checkpoint_json: string;
  counters_json: string;
  qualified_matched_count?: number;
  raw_checked_count?: number;
  source_coverage_json?: string;
  last_error: string | null;
  started_at: string;
  updated_at: string;
}

function parseSourceCoverage(raw: string | undefined): Record<string, SourceCoverageStats> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, SourceCoverageStats>)
      : {};
  } catch {
    return {};
  }
}

function mapRunRow(row: RunRow): DiscoveryRunRecord {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    jobId: row.job_id,
    state: row.state,
    currentStage: row.current_stage,
    checkpoint: JSON.parse(row.checkpoint_json) as DiscoveryCheckpoint,
    counters: JSON.parse(row.counters_json) as DiscoveryCounters,
    qualifiedMatchedCount: row.qualified_matched_count ?? 0,
    rawCheckedCount: row.raw_checked_count ?? 0,
    sourceCoverage: parseSourceCoverage(row.source_coverage_json),
    lastError: row.last_error,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
  };
}

export class DiscoveryRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getLatestRunForCampaign(campaignId: string): DiscoveryRunRecord | null {
    const row = this.db
      .prepare<[string], RunRow>(
        'SELECT * FROM discovery_run WHERE campaign_id = ? ORDER BY started_at DESC LIMIT 1',
      )
      .get(campaignId);
    return row ? mapRunRow(row) : null;
  }

  getActiveRun(): DiscoveryRunRecord | null {
    const row = this.db
      .prepare<[], RunRow>(
        `SELECT * FROM discovery_run WHERE state IN ('queued', 'running') ORDER BY updated_at DESC LIMIT 1`,
      )
      .get();
    return row ? mapRunRow(row) : null;
  }

  createRun(campaignId: string, jobId: string | null): DiscoveryRunRecord {
    const id = newUlid();
    const now = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO discovery_run (
          id, campaign_id, job_id, state, current_stage, checkpoint_json, counters_json, last_error, started_at, updated_at
        ) VALUES (?, ?, ?, 'queued', 'validate', ?, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        campaignId,
        jobId,
        JSON.stringify(INITIAL_CHECKPOINT),
        JSON.stringify(INITIAL_COUNTERS),
        now,
        now,
      );

    const row = this.db
      .prepare<[string], RunRow>('SELECT * FROM discovery_run WHERE id = ?')
      .get(id);
    if (!row) {
      throw new Error('Failed to create discovery run');
    }
    return mapRunRow(row);
  }

  updateRun(
    runId: string,
    patch: {
      jobId?: string | null;
      state?: DiscoveryRunState;
      currentStage?: DiscoveryStage;
      checkpoint?: DiscoveryCheckpoint;
      counters?: DiscoveryCounters;
      qualifiedMatchedCount?: number;
      rawCheckedCount?: number;
      sourceCoverage?: Record<string, SourceCoverageStats>;
      lastError?: string | null;
    },
  ): DiscoveryRunRecord {
    const currentRow = this.db
      .prepare<[string], RunRow>('SELECT * FROM discovery_run WHERE id = ?')
      .get(runId);
    if (!currentRow) {
      throw new Error(`Discovery run "${runId}" not found`);
    }

    const current = mapRunRow(currentRow);
    const nextState = patch.state ?? current.state;
    const nextStage = patch.currentStage ?? current.currentStage;
    const nextCheckpoint = patch.checkpoint ?? current.checkpoint;
    const nextCounters = patch.counters ?? current.counters;
    const nextQualified = patch.qualifiedMatchedCount ?? current.qualifiedMatchedCount;
    const nextRawChecked = patch.rawCheckedCount ?? current.rawCheckedCount;
    const nextCoverage = patch.sourceCoverage ?? current.sourceCoverage;
    const nextJobId = patch.jobId !== undefined ? patch.jobId : current.jobId;
    const nextError = patch.lastError !== undefined ? patch.lastError : current.lastError;
    const now = nowIsoUtc();

    this.db
      .prepare(
        `UPDATE discovery_run
         SET job_id = ?, state = ?, current_stage = ?, checkpoint_json = ?, counters_json = ?,
             qualified_matched_count = ?, raw_checked_count = ?, source_coverage_json = ?,
             last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextJobId,
        nextState,
        nextStage,
        JSON.stringify(nextCheckpoint),
        JSON.stringify(nextCounters),
        nextQualified,
        nextRawChecked,
        JSON.stringify(nextCoverage),
        nextError,
        now,
        runId,
      );

    return {
      ...current,
      jobId: nextJobId,
      state: nextState,
      currentStage: nextStage,
      checkpoint: nextCheckpoint,
      counters: nextCounters,
      qualifiedMatchedCount: nextQualified,
      rawCheckedCount: nextRawChecked,
      sourceCoverage: nextCoverage,
      lastError: nextError,
      updatedAt: now,
    };
  }

  appendEvent(
    campaignId: string,
    level: 'info' | 'warn' | 'error',
    stage: string,
    message: string,
  ): CampaignEventRecord {
    const id = newUlid();
    const createdAt = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO campaign_event (id, campaign_id, level, stage, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, campaignId, level, stage, message, createdAt);

    return { id, campaignId, level, stage, message, createdAt };
  }

  listRecentEvents(campaignId: string, limit = 50): CampaignEventRecord[] {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows = this.db
      .prepare<
        [string, number],
        {
          id: string;
          campaign_id: string;
          level: 'info' | 'warn' | 'error';
          stage: string;
          message: string;
          created_at: string;
        }
      >(
        `SELECT * FROM campaign_event
         WHERE campaign_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .all(campaignId, safeLimit);

    return rows.map((r) => ({
      id: r.id,
      campaignId: r.campaign_id,
      level: r.level,
      stage: r.stage,
      message: r.message,
      createdAt: r.created_at,
    }));
  }
}
