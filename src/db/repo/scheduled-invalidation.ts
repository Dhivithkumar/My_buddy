import { nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../client';

/**
 * Shared cascade invalidation helpers so any mutation to a draft, recipient contact,
 * business compliance/DNC state, suppression record, or global country policy
 * immediately invalidates affected durable `scheduled_send` authorizations.
 */
export function invalidateScheduledSendsByDraft(
  db: SqliteDatabase,
  draftId: string,
  reason: string,
): number {
  const now = nowIsoUtc();
  const res = db
    .prepare(
      `UPDATE scheduled_send
       SET status = 'invalidated',
           invalidated_reason = ?,
           updated_at = ?
       WHERE draft_id = ?
         AND status IN ('queued', 'blocked_manual_review')`,
    )
    .run(reason, now, draftId);
  return res.changes;
}

export function invalidateScheduledSendsByBusiness(
  db: SqliteDatabase,
  businessId: string,
  reason: string,
): number {
  const now = nowIsoUtc();
  const res = db
    .prepare(
      `UPDATE scheduled_send
       SET status = 'invalidated',
           invalidated_reason = ?,
           updated_at = ?
       WHERE business_id = ?
         AND status IN ('queued', 'blocked_manual_review')`,
    )
    .run(reason, now, businessId);
  return res.changes;
}

export function invalidateScheduledSendsBySuppression(
  db: SqliteDatabase,
  entityType: 'email' | 'domain' | 'phone',
  normalizedValue: string,
): number {
  const now = nowIsoUtc();
  if (entityType === 'email') {
    const res = db
      .prepare(
        `UPDATE scheduled_send
         SET status = 'invalidated',
             invalidated_reason = ?,
             updated_at = ?
         WHERE LOWER(authorized_to_email) = ?
           AND status IN ('queued', 'blocked_manual_review')`,
      )
      .run(`Recipient email "${normalizedValue}" was added to suppression list.`, now, normalizedValue);
    return res.changes;
  }

  if (entityType === 'domain') {
    const res = db
      .prepare(
        `UPDATE scheduled_send
         SET status = 'invalidated',
             invalidated_reason = ?,
             updated_at = ?
         WHERE (
           LOWER(authorized_to_email) LIKE ?
           OR business_id IN (SELECT id FROM business WHERE LOWER(registrable_domain) = ?)
         )
         AND status IN ('queued', 'blocked_manual_review')`,
      )
      .run(
        `Recipient domain "${normalizedValue}" was added to suppression list.`,
        now,
        `%@${normalizedValue}`,
        normalizedValue,
      );
    return res.changes;
  }

  const res = db
    .prepare(
      `UPDATE scheduled_send
       SET status = 'invalidated',
           invalidated_reason = ?,
           updated_at = ?
       WHERE business_id IN (SELECT id FROM business WHERE primary_phone_e164 = ?)
         AND status IN ('queued', 'blocked_manual_review')`,
    )
    .run(`Business phone "${normalizedValue}" was added to suppression list.`, now, normalizedValue);
  return res.changes;
}

export function invalidateAllQueuedScheduledSends(db: SqliteDatabase, reason: string): number {
  const now = nowIsoUtc();
  const res = db
    .prepare(
      `UPDATE scheduled_send
       SET status = 'invalidated',
           invalidated_reason = ?,
           updated_at = ?
       WHERE status = 'queued'`,
    )
    .run(reason, now);
  return res.changes;
}
