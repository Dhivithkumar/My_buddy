import { resolveFactHierarchy } from '../../core/evidence/fact-rules';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { ConfirmedBy, FactStatus } from '../../core/webintel/types';
import type { FactRecord, SharedFactStatus } from '../../shared/types';
import type { SqliteDatabase } from '../client';

interface FactRow {
  id: string;
  business_id: string;
  key: string;
  value_json: string;
  status: SharedFactStatus;
  evidence_ids_json: string;
  confirmed_by: 'rule' | 'human';
  source_rank: number;
  superseded_by_id: string | null;
  has_conflict: number;
  created_at: string;
}

function mapFactRow(row: FactRow): FactRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    key: row.key,
    valueJson: row.value_json,
    status: row.status,
    evidenceIdsJson: row.evidence_ids_json,
    confirmedBy: row.confirmed_by,
    sourceRank: row.source_rank,
    supersededById: row.superseded_by_id,
    hasConflict: row.has_conflict === 1,
    createdAt: row.created_at,
  };
}

export class FactRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getById(id: string): FactRecord | null {
    const row = this.db
      .prepare<[string], FactRow>('SELECT * FROM fact WHERE id = ?')
      .get(id);
    return row ? mapFactRow(row) : null;
  }

  listByBusiness(businessId: string): FactRecord[] {
    const rows = this.db
      .prepare<[string], FactRow>(
        'SELECT * FROM fact WHERE business_id = ? ORDER BY created_at DESC, id DESC',
      )
      .all(businessId);
    return rows.map(mapFactRow);
  }

  listActiveByBusinessIds(businessIds: readonly string[]): FactRecord[] {
    if (businessIds.length === 0) return [];
    const placeholders = businessIds.map(() => '?').join(',');
    const rows = this.db
      .prepare<string[], FactRow>(
        `SELECT * FROM fact
         WHERE business_id IN (${placeholders})
           AND status IN ('observed', 'verified')
         ORDER BY created_at DESC`,
      )
      .all(...businessIds);
    return rows.map(mapFactRow);
  }

  /**
   * Records a fact backed by non-empty evidence IDs using immutable supersession:
   * inserts the new row and marks superseded rows atomically inside a transaction
   * with an audit_log entry. Never overwrites fact values in place.
   */
  recordFact(input: {
    businessId: string;
    key: string;
    value: unknown;
    evidenceIds: readonly string[];
    confirmedBy: ConfirmedBy;
    sourceRank: number;
    status?: FactStatus;
  }): FactRecord | null {
    if (input.evidenceIds.length === 0) {
      throw new Error(`Fact "${input.key}" must reference at least one evidence ID`);
    }

    const valueJson = JSON.stringify(input.value);
    const now = nowIsoUtc();

    const tx = this.db.transaction((): FactRecord | null => {
      const existingActive = this.db
        .prepare<[string, string], FactRow>(
          `SELECT * FROM fact
           WHERE business_id = ? AND key = ? AND status IN ('observed', 'verified')`,
        )
        .all(input.businessId, input.key);

      const resolution = resolveFactHierarchy(
        existingActive.map((row) => ({
          id: row.id,
          key: row.key,
          valueJson: row.value_json,
          status: row.status,
          sourceRank: row.source_rank,
        })),
        valueJson,
        input.sourceRank,
      );

      if (resolution.action === 'no_change') {
        return existingActive[0] ? mapFactRow(existingActive[0]) : null;
      }

      const newId = newUlid();
      const targetStatus: FactStatus =
        input.status ?? (input.confirmedBy === 'human' ? 'verified' : 'observed');
      const flagConflict =
        resolution.action === 'supersede_existing'
          ? resolution.flagConflict
          : resolution.action === 'keep_existing_flag_conflict';

      // Insert new fact FIRST so self-referencing FK superseded_by_id -> newId is valid
      this.db
        .prepare(
          `INSERT INTO fact (
            id, business_id, key, value_json, status, evidence_ids_json,
            confirmed_by, source_rank, superseded_by_id, has_conflict, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        )
        .run(
          newId,
          input.businessId,
          input.key,
          valueJson,
          targetStatus,
          JSON.stringify([...new Set(input.evidenceIds)]),
          input.confirmedBy,
          input.sourceRank,
          flagConflict ? 1 : 0,
          now,
        );

      if (
        (resolution.action === 'supersede_existing' ||
          resolution.action === 'keep_existing_flag_conflict') &&
        resolution.supersedeIds.length > 0
      ) {
        const updateStmt = this.db.prepare(
          `UPDATE fact
           SET status = 'superseded', superseded_by_id = ?
           WHERE id = ?`,
        );
        for (const oldId of resolution.supersedeIds) {
          updateStmt.run(newId, oldId);
        }
      }

      if (flagConflict) {
        this.db
          .prepare(
            `UPDATE fact SET has_conflict = 1
             WHERE business_id = ? AND key = ? AND status IN ('observed', 'verified')`,
          )
          .run(input.businessId, input.key);
      }

      const created = this.getById(newId)!;
      this.db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, entity, entity_id, before_json, after_json)
           VALUES (?, ?, ?, 'fact_recorded', 'fact', ?, ?, ?)`,
        )
        .run(
          newUlid(),
          now,
          input.confirmedBy === 'human' ? 'user' : 'system',
          newId,
          existingActive.length > 0 ? JSON.stringify(existingActive.map(mapFactRow)) : null,
          JSON.stringify(created),
        );

      return created;
    });

    return tx();
  }

  /**
   * Applies human verify/reject decision to a fact without deleting history:
   * 'verify' inserts a human-verified superseding fact; 'reject' supersedes competing/rejected facts.
   */
  applyHumanDecision(factId: string, decision: 'verify' | 'reject'): FactRecord {
    const existing = this.getById(factId);
    if (!existing) {
      throw new Error(`Fact ${factId} not found`);
    }
    const now = nowIsoUtc();

    const tx = this.db.transaction((): FactRecord => {
      const competing = this.db
        .prepare<[string, string], FactRow>(
          `SELECT * FROM fact
           WHERE business_id = ? AND key = ? AND status IN ('observed', 'verified')`,
        )
        .all(existing.businessId, existing.key);

      if (decision === 'reject') {
        this.db
          .prepare(`UPDATE fact SET status = 'rejected', has_conflict = 0 WHERE id = ?`)
          .run(factId);
        const remainingActive = competing.filter((r) => r.id !== factId);
        if (remainingActive.length <= 1) {
          this.db
            .prepare(
              `UPDATE fact SET has_conflict = 0
               WHERE business_id = ? AND key = ? AND status IN ('observed', 'verified')`,
            )
            .run(existing.businessId, existing.key);
        }

        const after = this.getById(factId)!;
        this.db
          .prepare(
            `INSERT INTO audit_log (id, at, actor, action, entity, entity_id, before_json, after_json)
             VALUES (?, ?, 'user', 'fact_rejected', 'fact', ?, ?, ?)`,
          )
          .run(newUlid(), now, factId, JSON.stringify(existing), JSON.stringify(after));
        return after;
      }

      // Human verification supersedes any observed/conflicting facts for this key cleanly
      const verifiedId = newUlid();
      this.db
        .prepare(
          `INSERT INTO fact (
            id, business_id, key, value_json, status, evidence_ids_json,
            confirmed_by, source_rank, superseded_by_id, has_conflict, created_at
          ) VALUES (?, ?, ?, ?, 'verified', ?, 'human', 1, NULL, 0, ?)`,
        )
        .run(
          verifiedId,
          existing.businessId,
          existing.key,
          existing.valueJson,
          existing.evidenceIdsJson,
          now,
        );

      const supStmt = this.db.prepare(
        `UPDATE fact SET status = 'superseded', superseded_by_id = ?, has_conflict = 0 WHERE id = ?`,
      );
      for (const row of competing) {
        supStmt.run(verifiedId, row.id);
      }

      const created = this.getById(verifiedId)!;
      this.db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, entity, entity_id, before_json, after_json)
           VALUES (?, ?, 'user', 'fact_human_verified', 'fact', ?, ?, ?)`,
        )
        .run(newUlid(), now, verifiedId, JSON.stringify(existing), JSON.stringify(created));

      return created;
    });

    return tx();
  }
}
