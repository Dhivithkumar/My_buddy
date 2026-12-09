import { newUlid, nowIsoUtc } from '../../core/ids';
import type { LeadScoreResult } from '../../core/scoring/types';
import type { ScoreComponentItem, ScoreRecord } from '../../shared/types';
import type { SqliteDatabase } from '../client';

interface ScoreRow {
  id: string;
  business_id: string;
  campaign_id: string | null;
  total: number;
  displayed_total: number;
  components_json: string;
  weights_version: string;
  input_fingerprint: string;
  is_current: number;
  computed_at: string;
}

function parseComponentsJson(raw: string): ScoreComponentItem[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ScoreComponentItem[]) : [];
  } catch {
    return [];
  }
}

function mapScoreRow(row: ScoreRow): ScoreRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    campaignId: row.campaign_id,
    total: row.total,
    displayedTotal: row.displayed_total,
    components: parseComponentsJson(row.components_json),
    weightsVersion: row.weights_version,
    inputFingerprint: row.input_fingerprint,
    isCurrent: row.is_current === 1,
    computedAt: row.computed_at,
  };
}

export class ScoreRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getCurrentScore(businessId: string, campaignId: string | null): ScoreRecord | null {
    const row = campaignId
      ? this.db
          .prepare<[string, string], ScoreRow>(
            `SELECT * FROM score
             WHERE business_id = ? AND campaign_id = ? AND is_current = 1
             ORDER BY computed_at DESC LIMIT 1`,
          )
          .get(businessId, campaignId)
      : this.db
          .prepare<[string], ScoreRow>(
            `SELECT * FROM score
             WHERE business_id = ? AND is_current = 1
             ORDER BY CASE WHEN campaign_id IS NULL THEN 1 ELSE 0 END ASC, computed_at DESC
             LIMIT 1`,
          )
          .get(businessId);
    return row ? mapScoreRow(row) : null;
  }

  listHistory(businessId: string, campaignId?: string | null, limit = 25): ScoreRecord[] {
    if (campaignId !== undefined) {
      const rows = this.db
        .prepare<[string, string | null, number], ScoreRow>(
          `SELECT * FROM score
           WHERE business_id = ? AND campaign_id IS ?
           ORDER BY computed_at DESC LIMIT ?`,
        )
        .all(businessId, campaignId, limit);
      return rows.map(mapScoreRow);
    }

    const rows = this.db
      .prepare<[string, number], ScoreRow>(
        `SELECT * FROM score
         WHERE business_id = ?
         ORDER BY computed_at DESC LIMIT ?`,
      )
      .all(businessId, limit);
    return rows.map(mapScoreRow);
  }

  /**
   * Records a deterministic score idempotently:
   * skips insert when current row has identical inputFingerprint & weightsVersion;
   * otherwise preserves old row cleanly with is_current = 0 and inserts new history row.
   */
  recordScore(
    result: LeadScoreResult,
    computedAtIso = nowIsoUtc(),
  ): { record: ScoreRecord; recalculated: boolean } {
    const tx = this.db.transaction(() => {
      const current = this.db
        .prepare<[string, string | null], ScoreRow>(
          `SELECT * FROM score
           WHERE business_id = ? AND campaign_id IS ? AND is_current = 1
           LIMIT 1`,
        )
        .get(result.businessId, result.campaignId);

      if (
        current &&
        current.input_fingerprint === result.inputFingerprint &&
        current.weights_version === result.weightsVersion
      ) {
        return {
          record: mapScoreRow(current),
          recalculated: false,
        };
      }

      if (current) {
        this.db
          .prepare(
            `UPDATE score SET is_current = 0
             WHERE business_id = ? AND campaign_id IS ? AND is_current = 1`,
          )
          .run(result.businessId, result.campaignId);
      }

      const id = newUlid();
      const componentsJson = JSON.stringify(result.components);

      this.db
        .prepare(
          `INSERT INTO score (
            id, business_id, campaign_id, total, displayed_total,
            components_json, weights_version, input_fingerprint, is_current, computed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        )
        .run(
          id,
          result.businessId,
          result.campaignId,
          result.total,
          result.displayedTotal,
          componentsJson,
          result.weightsVersion,
          result.inputFingerprint,
          computedAtIso,
        );

      const inserted = this.db
        .prepare<[string], ScoreRow>('SELECT * FROM score WHERE id = ?')
        .get(id)!;

      return {
        record: mapScoreRow(inserted),
        recalculated: true,
      };
    });

    return tx.immediate();
  }
}
