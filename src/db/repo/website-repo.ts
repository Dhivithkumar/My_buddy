import { newUlid, nowIsoUtc } from '../../core/ids';
import type {
  OwnershipScoreBreakdown,
  WebsiteClassification,
  WebsiteSourceOrigin,
} from '../../core/webintel/types';
import type {
  SharedWebsiteClassification,
  SharedWebsiteSourceOrigin,
  WebsiteRecord,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';

interface WebsiteRow {
  id: string;
  business_id: string;
  url: string;
  domain: string;
  source_origin: SharedWebsiteSourceOrigin;
  classification: SharedWebsiteClassification;
  ownership_score: number;
  ownership_signals_json: string;
  http_status: number | null;
  final_url: string | null;
  attempt_count: number;
  last_target_failure_at: string | null;
  next_recheck_at: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapWebsiteRow(row: WebsiteRow): WebsiteRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    url: row.url,
    domain: row.domain,
    sourceOrigin: row.source_origin,
    classification: row.classification,
    ownershipScore: row.ownership_score,
    ownershipSignalsJson: row.ownership_signals_json,
    httpStatus: row.http_status,
    finalUrl: row.final_url,
    attemptCount: row.attempt_count,
    lastTargetFailureAt: row.last_target_failure_at,
    nextRecheckAt: row.next_recheck_at,
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class WebsiteRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getByBusinessAndDomain(businessId: string, domain: string): WebsiteRecord | null {
    const row = this.db
      .prepare<[string, string], WebsiteRow>(
        'SELECT * FROM website WHERE business_id = ? AND domain = ?',
      )
      .get(businessId, domain.toLowerCase());
    return row ? mapWebsiteRow(row) : null;
  }

  listByBusiness(businessId: string): WebsiteRecord[] {
    const rows = this.db
      .prepare<[string], WebsiteRow>(
        'SELECT * FROM website WHERE business_id = ? ORDER BY ownership_score DESC, updated_at DESC',
      )
      .all(businessId);
    return rows.map(mapWebsiteRow);
  }

  listByBusinessIds(businessIds: readonly string[]): WebsiteRecord[] {
    if (businessIds.length === 0) return [];
    const placeholders = businessIds.map(() => '?').join(',');
    const rows = this.db
      .prepare<string[], WebsiteRow>(
        `SELECT * FROM website WHERE business_id IN (${placeholders}) ORDER BY ownership_score DESC, updated_at DESC`,
      )
      .all(...businessIds);
    return rows.map(mapWebsiteRow);
  }

  upsertObservation(input: {
    businessId: string;
    url: string;
    domain: string;
    sourceOrigin: WebsiteSourceOrigin;
    classification: WebsiteClassification;
    ownership: OwnershipScoreBreakdown;
    httpStatus: number | null;
    finalUrl: string | null;
    attemptCount: number;
    lastTargetFailureAt: string | null;
    nextRecheckAt: string | null;
    lastCheckedAt: string;
  }): WebsiteRecord {
    const domain = input.domain.toLowerCase();
    const existing = this.getByBusinessAndDomain(input.businessId, domain);
    const now = nowIsoUtc();
    const signalsJson = JSON.stringify(input.ownership);

    if (!existing) {
      const id = newUlid();
      this.db
        .prepare(
          `INSERT INTO website (
            id, business_id, url, domain, source_origin, classification,
            ownership_score, ownership_signals_json, http_status, final_url,
            attempt_count, last_target_failure_at, next_recheck_at, last_checked_at,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.businessId,
          input.url,
          domain,
          input.sourceOrigin,
          input.classification,
          input.ownership.clampedScore,
          signalsJson,
          input.httpStatus,
          input.finalUrl,
          input.attemptCount,
          input.lastTargetFailureAt,
          input.nextRecheckAt,
          input.lastCheckedAt,
          now,
          now,
        );
      return this.getByBusinessAndDomain(input.businessId, domain)!;
    }

    const preservedOrigin =
      existing.sourceOrigin === 'human_entered' ? 'human_entered' : input.sourceOrigin;

    this.db
      .prepare(
        `UPDATE website
         SET url = ?,
             source_origin = ?,
             classification = ?,
             ownership_score = ?,
             ownership_signals_json = ?,
             http_status = ?,
             final_url = ?,
             attempt_count = ?,
             last_target_failure_at = ?,
             next_recheck_at = ?,
             last_checked_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.url,
        preservedOrigin,
        input.classification,
        input.ownership.clampedScore,
        signalsJson,
        input.httpStatus,
        input.finalUrl,
        input.attemptCount,
        input.lastTargetFailureAt,
        input.nextRecheckAt,
        input.lastCheckedAt,
        now,
        existing.id,
      );

    return this.getByBusinessAndDomain(input.businessId, domain)!;
  }

  listDueForRecheck(nowIso: string, limit = 100): WebsiteRecord[] {
    const rows = this.db
      .prepare<[string, number], WebsiteRow>(
        `SELECT * FROM website
         WHERE next_recheck_at IS NOT NULL AND next_recheck_at <= ?
         ORDER BY next_recheck_at ASC
         LIMIT ?`,
      )
      .all(nowIso, limit);
    return rows.map(mapWebsiteRow);
  }
}
