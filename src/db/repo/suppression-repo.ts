import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  extractDomainFromEmail,
  normalizeDomainForSuppression,
  normalizeEmailForSuppression,
  normalizePhoneForSuppression,
} from '../../core/outreach';
import type { SharedSuppressionReason, SuppressionRecord } from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { invalidateScheduledSendsBySuppression } from './scheduled-invalidation';

interface SuppressionRow {
  id: string;
  value_norm: string;
  entity_type: 'email' | 'domain' | 'phone';
  reason: SharedSuppressionReason;
  source_ref: string | null;
  created_at: string;
}

function mapSuppressionRow(row: SuppressionRow): SuppressionRecord {
  return {
    id: row.id,
    valueNorm: row.value_norm,
    entityType: row.entity_type,
    reason: row.reason,
    sourceRef: row.source_ref,
    createdAt: row.created_at,
  };
}

export function normalizeSuppressionValue(
  entityType: 'email' | 'domain' | 'phone',
  rawValue: string,
): string {
  if (entityType === 'email') {
    const norm = normalizeEmailForSuppression(rawValue);
    if (!norm) {
      throw new Error(`Invalid email address for suppression: "${rawValue}"`);
    }
    return norm;
  }
  if (entityType === 'domain') {
    const norm =
      extractDomainFromEmail(rawValue) ?? normalizeDomainForSuppression(rawValue);
    if (!norm) {
      throw new Error(`Invalid domain for suppression: "${rawValue}"`);
    }
    return norm;
  }
  const norm = normalizePhoneForSuppression(rawValue);
  if (!norm) {
    throw new Error(`Invalid phone number for suppression: "${rawValue}"`);
  }
  return norm;
}

export class SuppressionRepository {
  constructor(private readonly db: SqliteDatabase) {}

  listAll(): SuppressionRecord[] {
    const rows = this.db
      .prepare<[], SuppressionRow>('SELECT * FROM suppression ORDER BY created_at DESC')
      .all();
    return rows.map(mapSuppressionRow);
  }

  addSuppression(input: {
    entityType: 'email' | 'domain' | 'phone';
    value: string;
    reason: SharedSuppressionReason;
    sourceRef?: string | null;
  }): SuppressionRecord {
    const valueNorm = normalizeSuppressionValue(input.entityType, input.value);
    const existing = this.db
      .prepare<[string], SuppressionRow>('SELECT * FROM suppression WHERE value_norm = ?')
      .get(valueNorm);

    if (existing) {
      const updatedReason = existing.reason === 'opt_out' ? existing.reason : input.reason;
      this.db
        .prepare('UPDATE suppression SET reason = ?, source_ref = COALESCE(?, source_ref) WHERE id = ?')
        .run(updatedReason, input.sourceRef ?? null, existing.id);
      invalidateScheduledSendsBySuppression(this.db, input.entityType, valueNorm);
      return mapSuppressionRow({
        ...existing,
        reason: updatedReason,
        source_ref: input.sourceRef ?? existing.source_ref,
      });
    }

    const id = newUlid();
    const now = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO suppression (id, value_norm, entity_type, reason, source_ref, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, valueNorm, input.entityType, input.reason, input.sourceRef ?? null, now);

    invalidateScheduledSendsBySuppression(this.db, input.entityType, valueNorm);

    return {
      id,
      valueNorm,
      entityType: input.entityType,
      reason: input.reason,
      sourceRef: input.sourceRef ?? null,
      createdAt: now,
    };
  }

  removeSuppression(id: string): boolean {
    const info = this.db.prepare('DELETE FROM suppression WHERE id = ?').run(id);
    return info.changes > 0;
  }
}
