import { newUlid, nowIsoUtc } from '../../core/ids';
import type { OpportunityCandidateResult } from '../../core/opportunity/types';
import type {
  OpportunityMissingInfoItem,
  OpportunityRecord,
  SharedOpportunityConfidence,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';

interface OpportunityJoinRow {
  id: string;
  business_id: string;
  service_id: string | null;
  service_code: string | null;
  service_name: string | null;
  code: string;
  title: string;
  problem_text: string;
  evidence_fact_ids_json: string;
  evidence_ids_json: string;
  inferred: number;
  confidence: SharedOpportunityConfidence;
  confidence_reason: string;
  missing_info_json: string;
  angle: string;
  playbook_category: string;
  playbook_version: number;
  status: 'active' | 'superseded';
  input_fingerprint: string;
  created_at: string;
  updated_at: string;
}

function safeJsonArray<T>(raw: string): T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapOpportunityRow(row: OpportunityJoinRow): OpportunityRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    serviceId: row.service_id,
    serviceCode: row.service_code,
    serviceName: row.service_name,
    code: row.code,
    title: row.title,
    problemText: row.problem_text,
    evidenceFactIds: safeJsonArray<string>(row.evidence_fact_ids_json),
    evidenceIds: safeJsonArray<string>(row.evidence_ids_json),
    inferred: row.inferred === 1,
    confidence: row.confidence,
    confidenceReason: row.confidence_reason,
    missingInfo: safeJsonArray<OpportunityMissingInfoItem>(row.missing_info_json),
    angle: row.angle,
    playbookCategory: row.playbook_category,
    playbookVersion: row.playbook_version,
    status: row.status,
    inputFingerprint: row.input_fingerprint,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class OpportunityRepository {
  constructor(private readonly db: SqliteDatabase) {}

  listByBusiness(businessId: string, includeSuperseded = false): OpportunityRecord[] {
    const statusClause = includeSuperseded ? '' : `AND o.status = 'active'`;
    const rows = this.db
      .prepare<[string], OpportunityJoinRow>(
        `SELECT o.*, s.code AS service_code, s.name AS service_name
         FROM opportunity o
         LEFT JOIN service s ON s.id = o.service_id
         WHERE o.business_id = ? ${statusClause}
         ORDER BY
           CASE o.status WHEN 'active' THEN 0 ELSE 1 END ASC,
           CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC,
           o.updated_at DESC`,
      )
      .all(businessId);
    return rows.map(mapOpportunityRow);
  }

  /**
   * Synchronizes active opportunities for a business cleanly inside a transaction:
   * - Avoids writes when identical (code, playbookVersion, inputFingerprint) already exists.
   * - Updates in place if (business_id, code, playbook_version) changed due to new facts.
   * - Marks stale active rules (or older playbook versions) 'superseded' without deleting evidence/facts.
   */
  syncBusinessOpportunities(
    businessId: string,
    candidates: readonly OpportunityCandidateResult[],
  ): { saved: OpportunityRecord[]; changed: boolean } {
    const now = nowIsoUtc();
    let changed = false;

    const tx = this.db.transaction(() => {
      const existingAll = this.db
        .prepare<[string], { id: string; code: string; playbook_version: number; status: string; input_fingerprint: string }>(
          `SELECT id, code, playbook_version, status, input_fingerprint
           FROM opportunity WHERE business_id = ?`,
        )
        .all(businessId);

      const byUniqueKey = new Map(
        existingAll.map((r) => [`${r.code}::${r.playbook_version}`, r]),
      );
      const keepKeys = new Set(
        candidates.map((c) => `${c.code}::${c.playbookVersion}`),
      );

      // Mark previously active rows no longer in active match set as superseded
      for (const row of existingAll) {
        const key = `${row.code}::${row.playbook_version}`;
        if (row.status === 'active' && !keepKeys.has(key)) {
          this.db
            .prepare(`UPDATE opportunity SET status = 'superseded', updated_at = ? WHERE id = ?`)
            .run(now, row.id);
          changed = true;
        }
      }

      for (const cand of candidates) {
        const key = `${cand.code}::${cand.playbookVersion}`;
        const existing = byUniqueKey.get(key);
        const factIdsJson = JSON.stringify(cand.evidenceFactIds);
        const evIdsJson = JSON.stringify(cand.evidenceIds);
        const missingJson = JSON.stringify(cand.missingInfo);

        if (!existing) {
          this.db
            .prepare(
              `INSERT INTO opportunity (
                id, business_id, service_id, code, title, problem_text,
                evidence_fact_ids_json, evidence_ids_json, inferred, confidence,
                confidence_reason, missing_info_json, angle, playbook_category,
                playbook_version, status, input_fingerprint, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
            )
            .run(
              newUlid(),
              businessId,
              cand.serviceId,
              cand.code,
              cand.title,
              cand.problemText,
              factIdsJson,
              evIdsJson,
              cand.inferred ? 1 : 0,
              cand.confidence,
              cand.confidenceReason,
              missingJson,
              cand.angle,
              cand.playbookCategory,
              cand.playbookVersion,
              cand.inputFingerprint,
              now,
              now,
            );
          changed = true;
          continue;
        }

        if (
          existing.status !== 'active' ||
          existing.input_fingerprint !== cand.inputFingerprint
        ) {
          this.db
            .prepare(
              `UPDATE opportunity
               SET service_id = ?,
                   title = ?,
                   problem_text = ?,
                   evidence_fact_ids_json = ?,
                   evidence_ids_json = ?,
                   inferred = ?,
                   confidence = ?,
                   confidence_reason = ?,
                   missing_info_json = ?,
                   angle = ?,
                   playbook_category = ?,
                   status = 'active',
                   input_fingerprint = ?,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(
              cand.serviceId,
              cand.title,
              cand.problemText,
              factIdsJson,
              evIdsJson,
              cand.inferred ? 1 : 0,
              cand.confidence,
              cand.confidenceReason,
              missingJson,
              cand.angle,
              cand.playbookCategory,
              cand.inputFingerprint,
              now,
              existing.id,
            );
          changed = true;
        }
      }

      return {
        saved: this.listByBusiness(businessId, false),
        changed,
      };
    });

    return tx.immediate();
  }
}
