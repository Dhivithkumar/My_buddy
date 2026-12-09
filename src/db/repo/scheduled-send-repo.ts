import { newUlid, nowIsoUtc } from '../../core/ids';
import type {
  CountryLeadExceptionRecord,
  ScheduledSendRecord,
  ScheduledSendStatus,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { AuditRepository } from './audit-repo';

interface ScheduledSendRow {
  id: string;
  draft_id: string;
  business_id: string;
  business_name?: string;
  recipient_timezone: string | null;
  timezone_confidence: 'high' | 'unknown';
  status: ScheduledSendStatus;
  next_window_start_utc: string | null;
  next_window_end_utc: string | null;
  approved_content_hash: string;
  authorized_contact_point_id: string | null;
  authorized_to_email: string;
  authorized_country_code: string;
  authorized_country_policy_tier: string;
  authorized_timezone: string | null;
  authorized_legal_verified: number;
  user_confirmed_at: string;
  invalidated_reason: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

interface CountryLeadExceptionRow {
  id: string;
  business_id: string;
  country_code: string;
  policy_tier: string;
  approved_by_human: number;
  verification_note: string;
  approved_at: string;
}

function mapScheduledSendRow(row: ScheduledSendRow): ScheduledSendRecord {
  return {
    id: row.id,
    draftId: row.draft_id,
    businessId: row.business_id,
    ...(row.business_name !== undefined ? { businessName: row.business_name } : {}),
    recipientTimezone: row.recipient_timezone,
    timezoneConfidence: row.timezone_confidence,
    status: row.status,
    nextWindowStartUtc: row.next_window_start_utc,
    nextWindowEndUtc: row.next_window_end_utc,
    approvedContentHash: row.approved_content_hash,
    authorizedContactPointId: row.authorized_contact_point_id,
    authorizedToEmail: row.authorized_to_email,
    authorizedCountryCode: row.authorized_country_code,
    authorizedCountryPolicyTier: row.authorized_country_policy_tier,
    authorizedTimezone: row.authorized_timezone,
    authorizedLegalVerified: row.authorized_legal_verified === 1,
    userConfirmedAt: row.user_confirmed_at,
    invalidatedReason: row.invalidated_reason,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapExceptionRow(row: CountryLeadExceptionRow): CountryLeadExceptionRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    countryCode: row.country_code,
    policyTier: row.policy_tier,
    approvedByHuman: row.approved_by_human === 1,
    verificationNote: row.verification_note,
    approvedAt: row.approved_at,
  };
}

export class ScheduledSendRepository {
  private readonly auditRepo: AuditRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.auditRepo = new AuditRepository(db);
  }

  getById(id: string): ScheduledSendRecord | null {
    const row = this.db
      .prepare<[string], ScheduledSendRow>(
        `SELECT s.*, b.display_name as business_name
         FROM scheduled_send s
         JOIN business b ON b.id = s.business_id
         WHERE s.id = ?`,
      )
      .get(id);
    return row ? mapScheduledSendRow(row) : null;
  }

  getByDraftId(draftId: string): ScheduledSendRecord | null {
    const row = this.db
      .prepare<[string], ScheduledSendRow>(
        `SELECT s.*, b.display_name as business_name
         FROM scheduled_send s
         JOIN business b ON b.id = s.business_id
         WHERE s.draft_id = ?`,
      )
      .get(draftId);
    return row ? mapScheduledSendRow(row) : null;
  }

  listAll(statusFilter?: ScheduledSendStatus): ScheduledSendRecord[] {
    const sql = statusFilter
      ? `SELECT s.*, b.display_name as business_name
         FROM scheduled_send s
         JOIN business b ON b.id = s.business_id
         WHERE s.status = ?
         ORDER BY COALESCE(s.next_window_start_utc, s.updated_at) ASC`
      : `SELECT s.*, b.display_name as business_name
         FROM scheduled_send s
         JOIN business b ON b.id = s.business_id
         ORDER BY CASE s.status
           WHEN 'queued' THEN 1
           WHEN 'blocked_manual_review' THEN 2
           WHEN 'invalidated' THEN 3
           WHEN 'failed' THEN 4
           ELSE 5
         END ASC, s.updated_at DESC`;
    const rows = statusFilter
      ? this.db.prepare<[string], ScheduledSendRow>(sql).all(statusFilter)
      : this.db.prepare<[], ScheduledSendRow>(sql).all();
    return rows.map(mapScheduledSendRow);
  }

  getQueueCounts(): {
    queued: number;
    blockedManualReview: number;
    invalidated: number;
    sent: number;
  } {
    const row = this.db
      .prepare<
        [],
        {
          queued_cnt: number;
          blocked_cnt: number;
          invalidated_cnt: number;
          sent_cnt: number;
        }
      >(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END), 0) as queued_cnt,
           COALESCE(SUM(CASE WHEN status = 'blocked_manual_review' THEN 1 ELSE 0 END), 0) as blocked_cnt,
           COALESCE(SUM(CASE WHEN status = 'invalidated' THEN 1 ELSE 0 END), 0) as invalidated_cnt,
           COALESCE(SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END), 0) as sent_cnt
         FROM scheduled_send`,
      )
      .get();
    return {
      queued: row?.queued_cnt ?? 0,
      blockedManualReview: row?.blocked_cnt ?? 0,
      invalidated: row?.invalidated_cnt ?? 0,
      sent: row?.sent_cnt ?? 0,
    };
  }

  upsertScheduledSend(input: {
    draftId: string;
    businessId: string;
    recipientTimezone: string | null;
    timezoneConfidence: 'high' | 'unknown';
    status: ScheduledSendStatus;
    nextWindowStartUtc: string | null;
    nextWindowEndUtc: string | null;
    approvedContentHash: string;
    authorizedContactPointId: string | null;
    authorizedToEmail: string;
    authorizedCountryCode: string;
    authorizedCountryPolicyTier: string;
    authorizedTimezone: string | null;
    authorizedLegalVerified: boolean;
    userConfirmedAt: string;
    lastError?: string | null;
  }): ScheduledSendRecord {
    const tx = this.db.transaction(() => {
      const existing = this.getByDraftId(input.draftId);
      const id = existing?.id ?? newUlid();
      const now = nowIsoUtc();

      this.db
        .prepare(
          `INSERT INTO scheduled_send (
            id, draft_id, business_id, recipient_timezone, timezone_confidence, status,
            next_window_start_utc, next_window_end_utc, approved_content_hash,
            authorized_contact_point_id, authorized_to_email, authorized_country_code,
            authorized_country_policy_tier, authorized_timezone, authorized_legal_verified,
            user_confirmed_at, invalidated_reason, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
          ON CONFLICT(draft_id) DO UPDATE SET
            recipient_timezone = excluded.recipient_timezone,
            timezone_confidence = excluded.timezone_confidence,
            status = excluded.status,
            next_window_start_utc = excluded.next_window_start_utc,
            next_window_end_utc = excluded.next_window_end_utc,
            approved_content_hash = excluded.approved_content_hash,
            authorized_contact_point_id = excluded.authorized_contact_point_id,
            authorized_to_email = excluded.authorized_to_email,
            authorized_country_code = excluded.authorized_country_code,
            authorized_country_policy_tier = excluded.authorized_country_policy_tier,
            authorized_timezone = excluded.authorized_timezone,
            authorized_legal_verified = excluded.authorized_legal_verified,
            user_confirmed_at = excluded.user_confirmed_at,
            invalidated_reason = NULL,
            last_error = excluded.last_error,
            updated_at = excluded.updated_at`,
        )
        .run(
          id,
          input.draftId,
          input.businessId,
          input.recipientTimezone,
          input.timezoneConfidence,
          input.status,
          input.nextWindowStartUtc,
          input.nextWindowEndUtc,
          input.approvedContentHash,
          input.authorizedContactPointId,
          input.authorizedToEmail,
          input.authorizedCountryCode,
          input.authorizedCountryPolicyTier,
          input.authorizedTimezone,
          input.authorizedLegalVerified ? 1 : 0,
          input.userConfirmedAt,
          input.lastError ?? null,
          now,
          now,
        );

      const saved = this.getByDraftId(input.draftId)!;
      this.auditRepo.record({
        actor: 'human',
        action: 'scheduled_send_authorized',
        entity: 'scheduled_send',
        entityId: saved.id,
        after: {
          draftId: saved.draftId,
          status: saved.status,
          authorizedToEmail: saved.authorizedToEmail,
          authorizedCountryCode: saved.authorizedCountryCode,
          authorizedTimezone: saved.authorizedTimezone,
          approvedContentHash: saved.approvedContentHash,
        },
      });
      return saved;
    });

    return tx();
  }

  listDueQueued(nowUtcIso: string): ScheduledSendRecord[] {
    const rows = this.db
      .prepare<[string, string], ScheduledSendRow>(
        `SELECT s.*, b.display_name as business_name
         FROM scheduled_send s
         JOIN business b ON b.id = s.business_id
         WHERE s.status = 'queued'
           AND s.timezone_confidence = 'high'
           AND s.next_window_start_utc IS NOT NULL
           AND s.next_window_end_utc IS NOT NULL
           AND s.next_window_start_utc <= ?
           AND s.next_window_end_utc >= ?
         ORDER BY s.next_window_start_utc ASC`,
      )
      .all(nowUtcIso, nowUtcIso);
    return rows.map(mapScheduledSendRow);
  }

  listExpiredWindowQueued(nowUtcIso: string): ScheduledSendRecord[] {
    const rows = this.db
      .prepare<[string], ScheduledSendRow>(
        `SELECT s.*, b.display_name as business_name
         FROM scheduled_send s
         JOIN business b ON b.id = s.business_id
         WHERE s.status = 'queued'
           AND s.timezone_confidence = 'high'
           AND s.next_window_end_utc IS NOT NULL
           AND s.next_window_end_utc < ?`,
      )
      .all(nowUtcIso);
    return rows.map(mapScheduledSendRow);
  }

  rollWindowForward(id: string, nextStartUtc: string, nextEndUtc: string): void {
    const now = nowIsoUtc();
    this.db
      .prepare(
        `UPDATE scheduled_send
         SET next_window_start_utc = ?, next_window_end_utc = ?, updated_at = ?
         WHERE id = ? AND status = 'queued'`,
      )
      .run(nextStartUtc, nextEndUtc, now, id);
  }

  updateStatus(
    id: string,
    status: ScheduledSendStatus,
    options?: { invalidatedReason?: string | null; lastError?: string | null },
  ): ScheduledSendRecord {
    const now = nowIsoUtc();
    this.db
      .prepare(
        `UPDATE scheduled_send
         SET status = ?,
             invalidated_reason = COALESCE(?, invalidated_reason),
             last_error = COALESCE(?, last_error),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        status,
        options?.invalidatedReason ?? null,
        options?.lastError ?? null,
        now,
        id,
      );
    return this.getById(id)!;
  }

  invalidateByDraftId(draftId: string, reason: string): number {
    const now = nowIsoUtc();
    const res = this.db
      .prepare(
        `UPDATE scheduled_send
         SET status = 'invalidated', invalidated_reason = ?, updated_at = ?
         WHERE draft_id = ? AND status IN ('queued', 'blocked_manual_review')`,
      )
      .run(reason, now, draftId);
    return res.changes;
  }

  invalidateByBusinessId(businessId: string, reason: string): number {
    const now = nowIsoUtc();
    const res = this.db
      .prepare(
        `UPDATE scheduled_send
         SET status = 'invalidated', invalidated_reason = ?, updated_at = ?
         WHERE business_id = ? AND status IN ('queued', 'blocked_manual_review')`,
      )
      .run(reason, now, businessId);
    return res.changes;
  }

  invalidateAllPendingForPolicyChange(reason: string): number {
    const now = nowIsoUtc();
    const res = this.db
      .prepare(
        `UPDATE scheduled_send
         SET status = 'invalidated', invalidated_reason = ?, updated_at = ?
         WHERE status = 'queued'`,
      )
      .run(reason, now);
    return res.changes;
  }

  getCountryLeadException(businessId: string): CountryLeadExceptionRecord | null {
    const row = this.db
      .prepare<[string], CountryLeadExceptionRow>(
        'SELECT * FROM country_lead_exception WHERE business_id = ?',
      )
      .get(businessId);
    return row ? mapExceptionRow(row) : null;
  }

  grantCountryLeadException(input: {
    businessId: string;
    countryCode: string;
    policyTier: string;
    verificationNote: string;
  }): CountryLeadExceptionRecord {
    const note = input.verificationNote.trim();
    if (note.length < 3) {
      throw new Error('Verification note is required when granting a country compliance exception.');
    }
    const id = newUlid();
    const now = nowIsoUtc();
    const normalizedCountry = input.countryCode.trim().toUpperCase();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO country_lead_exception (
            id, business_id, country_code, policy_tier, approved_by_human, verification_note, approved_at
          ) VALUES (?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(business_id) DO UPDATE SET
            country_code = excluded.country_code,
            policy_tier = excluded.policy_tier,
            approved_by_human = 1,
            verification_note = excluded.verification_note,
            approved_at = excluded.approved_at`,
        )
        .run(id, input.businessId, normalizedCountry, input.policyTier, note, now);

      const saved = this.getCountryLeadException(input.businessId)!;
      this.auditRepo.record({
        actor: 'human',
        action: 'country_lead_exception_granted',
        entity: 'business',
        entityId: input.businessId,
        after: saved,
      });
      return saved;
    });

    return tx();
  }

  revokeCountryLeadException(businessId: string, reason: string): void {
    const tx = this.db.transaction(() => {
      const existing = this.getCountryLeadException(businessId);
      if (!existing) return;
      this.db.prepare('DELETE FROM country_lead_exception WHERE business_id = ?').run(businessId);
      this.invalidateByBusinessId(businessId, reason);
      this.auditRepo.record({
        actor: 'human',
        action: 'country_lead_exception_revoked',
        entity: 'business',
        entityId: businessId,
        before: existing,
        after: { reason },
      });
    });
    tx();
  }
}
