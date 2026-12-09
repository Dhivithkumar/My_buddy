import { pickHigherVerificationLevel } from '../../core/contacts/verify-rules';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { ContactPointType, VerificationLevel } from '../../core/webintel/types';
import type {
  ContactPointRecord,
  SharedContactType,
  SharedVerificationLevel,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { invalidateScheduledSendsByBusiness } from './scheduled-invalidation';

interface ContactRow {
  id: string;
  business_id: string;
  type: SharedContactType;
  value: string;
  value_norm: string;
  source_evidence_id: string | null;
  verification_level: SharedVerificationLevel;
  is_primary: number;
  suppressed: number;
  person_name?: string | null;
  role_designation?: string | null;
  source_url?: string | null;
  collected_at?: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapContactRow(row: ContactRow): ContactPointRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    type: row.type,
    value: row.value,
    valueNorm: row.value_norm,
    sourceEvidenceId: row.source_evidence_id,
    verificationLevel: row.verification_level,
    isPrimary: row.is_primary === 1,
    suppressed: row.suppressed === 1,
    personName: row.person_name ?? null,
    roleDesignation: row.role_designation ?? null,
    sourceUrl: row.source_url ?? null,
    collectedAt: row.collected_at ?? null,
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ContactPointRepository {
  private attributionColumnsCache: boolean | null = null;

  constructor(private readonly db: SqliteDatabase) {}

  private hasAttributionColumns(): boolean {
    if (this.attributionColumnsCache !== null) {
      return this.attributionColumnsCache;
    }
    const cols = this.db.pragma('table_info(contact_point)') as Array<{ name: string }>;
    this.attributionColumnsCache = cols.some((c) => c.name === 'person_name');
    return this.attributionColumnsCache;
  }

  getById(id: string): ContactPointRecord | null {
    const row = this.db
      .prepare<[string], ContactRow>('SELECT * FROM contact_point WHERE id = ?')
      .get(id);
    return row ? mapContactRow(row) : null;
  }

  getByUniqueKey(
    businessId: string,
    type: ContactPointType,
    valueNorm: string,
  ): ContactPointRecord | null {
    const row = this.db
      .prepare<[string, string, string], ContactRow>(
        'SELECT * FROM contact_point WHERE business_id = ? AND type = ? AND value_norm = ?',
      )
      .get(businessId, type, valueNorm);
    return row ? mapContactRow(row) : null;
  }

  listByBusiness(businessId: string): ContactPointRecord[] {
    const rows = this.db
      .prepare<[string], ContactRow>(
        `SELECT * FROM contact_point
         WHERE business_id = ?
         ORDER BY is_primary DESC,
           CASE verification_level
             WHEN 'human_confirmed' THEN 1
             WHEN 'published_on_official_site' THEN 2
             WHEN 'mx_present' THEN 3
             WHEN 'domain_exists' THEN 4
             WHEN 'syntax_valid' THEN 5
             ELSE 6
           END ASC,
           updated_at DESC`,
      )
      .all(businessId);
    return rows.map(mapContactRow);
  }

  listByBusinessIds(businessIds: readonly string[]): ContactPointRecord[] {
    if (businessIds.length === 0) return [];
    const placeholders = businessIds.map(() => '?').join(',');
    const rows = this.db
      .prepare<string[], ContactRow>(
        `SELECT * FROM contact_point
         WHERE business_id IN (${placeholders})
         ORDER BY is_primary DESC, updated_at DESC`,
      )
      .all(...businessIds);
    return rows.map(mapContactRow);
  }

  /**
   * Inserts or updates a deduplicated contact point, respecting human confirmations
   * and attaching valid source_evidence_id references.
   */
  upsertContact(input: {
    businessId: string;
    type: ContactPointType;
    value: string;
    valueNorm: string;
    sourceEvidenceId?: string | null;
    verificationLevel: VerificationLevel;
    personName?: string | null;
    roleDesignation?: string | null;
    sourceUrl?: string | null;
    collectedAt?: string | null;
    lastCheckedAt?: string | null;
  }): ContactPointRecord {
    const now = nowIsoUtc();
    const existing = this.getByUniqueKey(input.businessId, input.type, input.valueNorm);

    if (!existing) {
      const id = newUlid();
      const existingSameType = this.db
        .prepare<[string, string], { id: string }>(
          'SELECT id FROM contact_point WHERE business_id = ? AND type = ? LIMIT 1',
        )
        .get(input.businessId, input.type);

      if (this.hasAttributionColumns()) {
        this.db
          .prepare(
            `INSERT INTO contact_point (
              id, business_id, type, value, value_norm, source_evidence_id,
              verification_level, is_primary, suppressed, person_name, role_designation, source_url, collected_at, last_checked_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            input.businessId,
            input.type,
            input.value,
            input.valueNorm,
            input.sourceEvidenceId ?? null,
            input.verificationLevel,
            existingSameType ? 0 : 1,
            input.personName ?? null,
            input.roleDesignation ?? null,
            input.sourceUrl ?? null,
            input.collectedAt ?? now,
            input.lastCheckedAt ?? now,
            now,
            now,
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO contact_point (
              id, business_id, type, value, value_norm, source_evidence_id,
              verification_level, is_primary, suppressed, last_checked_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
          )
          .run(
            id,
            input.businessId,
            input.type,
            input.value,
            input.valueNorm,
            input.sourceEvidenceId ?? null,
            input.verificationLevel,
            existingSameType ? 0 : 1,
            input.lastCheckedAt ?? now,
            now,
            now,
          );
      }
      return this.getById(id)!;
    }

    const mergedLevel = pickHigherVerificationLevel(
      existing.verificationLevel,
      input.verificationLevel,
    );
    const mergedEvidenceId = input.sourceEvidenceId ?? existing.sourceEvidenceId;
    const mergedPersonName = input.personName ?? existing.personName ?? null;
    const mergedRole = input.roleDesignation ?? existing.roleDesignation ?? null;
    const mergedSourceUrl = input.sourceUrl ?? existing.sourceUrl ?? null;
    const mergedCollectedAt = existing.collectedAt ?? input.collectedAt ?? now;

    if (this.hasAttributionColumns()) {
      this.db
        .prepare(
          `UPDATE contact_point
           SET value = ?,
               source_evidence_id = ?,
               verification_level = ?,
               person_name = ?,
               role_designation = ?,
               source_url = ?,
               collected_at = ?,
               last_checked_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.value,
          mergedEvidenceId,
          mergedLevel,
          mergedPersonName,
          mergedRole,
          mergedSourceUrl,
          mergedCollectedAt,
          input.lastCheckedAt ?? existing.lastCheckedAt ?? now,
          now,
          existing.id,
        );
    } else {
      this.db
        .prepare(
          `UPDATE contact_point
           SET value = ?,
               source_evidence_id = ?,
               verification_level = ?,
               last_checked_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.value,
          mergedEvidenceId,
          mergedLevel,
          input.lastCheckedAt ?? existing.lastCheckedAt ?? now,
          now,
          existing.id,
        );
    }

    return this.getById(existing.id)!;
  }

  applyHumanDecision(
    contactId: string,
    decision: 'confirm' | 'invalidate' | 'set_primary',
  ): ContactPointRecord {
    const existing = this.getById(contactId);
    if (!existing) {
      throw new Error(`Contact point ${contactId} not found`);
    }
    const now = nowIsoUtc();

    const tx = this.db.transaction(() => {
      if (decision === 'confirm') {
        this.db
          .prepare(
            `UPDATE contact_point
             SET verification_level = 'human_confirmed', last_checked_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(now, now, contactId);
      } else if (decision === 'invalidate') {
        this.db
          .prepare(
            `UPDATE contact_point
             SET verification_level = 'invalid', is_primary = 0, last_checked_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(now, now, contactId);
      } else {
        this.db
          .prepare(
            `UPDATE contact_point SET is_primary = 0, updated_at = ?
             WHERE business_id = ? AND type = ?`,
          )
          .run(now, existing.businessId, existing.type);
        this.db
          .prepare(`UPDATE contact_point SET is_primary = 1, updated_at = ? WHERE id = ?`)
          .run(now, contactId);
      }

      const after = this.getById(contactId);
      if (decision === 'invalidate' || decision === 'set_primary') {
        invalidateScheduledSendsByBusiness(
          this.db,
          existing.businessId,
          `Contact verification/primary status changed (${decision}).`,
        );
      }
      this.db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, entity, entity_id, before_json, after_json)
           VALUES (?, ?, 'user', ?, 'contact_point', ?, ?, ?)`,
        )
        .run(
          newUlid(),
          now,
          `contact_${decision}`,
          contactId,
          JSON.stringify(existing),
          JSON.stringify(after),
        );
      return after!;
    });

    return tx();
  }
}
