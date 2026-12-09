import { newUlid, nowIsoUtc } from '../../core/ids';
import type {
  OutboundMessageRecord,
  OutreachLimitsDto,
  SharedContactType,
  SharedVerificationLevel,
  SharedWebsiteClassification,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { CrmRepository } from './crm-repo';
import type { StoredOutreachLimitsConfig } from './setting-repo';

interface DraftSendCheckRow {
  id: string;
  business_id: string;
  contact_point_id: string | null;
  status: string;
  content_hash: string;
}

export class OutreachRepository {
  private readonly crmRepo: CrmRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.crmRepo = new CrmRepository(db);
  }

  getSendLimitsStatus(config: StoredOutreachLimitsConfig): OutreachLimitsDto {
    const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const countRow = this.db
      .prepare<[string], { cnt: number }>(
        `SELECT COUNT(*) as cnt FROM message WHERE direction = 'out' AND sent_at >= ?`,
      )
      .get(cutoffIso);
    const lastRow = this.db
      .prepare<[], { sent_at: string }>(
        `SELECT sent_at FROM message WHERE direction = 'out' ORDER BY sent_at DESC LIMIT 1`,
      )
      .get();

    const sendsToday = countRow?.cnt ?? 0;
    return {
      dailySendCap: config.dailySendCap,
      minSendIntervalSeconds: config.minSendIntervalSeconds,
      allowedCountries: config.allowedCountries,
      sendsToday,
      sendsRemainingToday: Math.max(0, config.dailySendCap - sendsToday),
      lastSentAt: lastRow?.sent_at ?? null,
    };
  }

  getLastContactedAt(businessId: string, recipientDomain: string | null): string | null {
    const row = recipientDomain
      ? this.db
          .prepare<[string, string], { sent_at: string }>(
            `SELECT sent_at FROM message
             WHERE direction = 'out' AND (business_id = ? OR recipient_domain = ?)
             ORDER BY sent_at DESC LIMIT 1`,
          )
          .get(businessId, recipientDomain)
      : this.db
          .prepare<[string], { sent_at: string }>(
            `SELECT sent_at FROM message
             WHERE direction = 'out' AND business_id = ?
             ORDER BY sent_at DESC LIMIT 1`,
          )
          .get(businessId);
    return row?.sent_at ?? null;
  }

  getContactSendDetails(contactPointId: string | null): {
    verificationLevel: SharedVerificationLevel | null;
    hasPublishedEvidence: boolean;
    contactType: SharedContactType | null;
  } {
    if (!contactPointId) {
      return { verificationLevel: null, hasPublishedEvidence: false, contactType: null };
    }
    const row = this.db
      .prepare<
        [string],
        {
          type: SharedContactType;
          verification_level: SharedVerificationLevel;
          source_evidence_id: string | null;
        }
      >('SELECT type, verification_level, source_evidence_id FROM contact_point WHERE id = ?')
      .get(contactPointId);
    if (!row) {
      return { verificationLevel: null, hasPublishedEvidence: false, contactType: null };
    }
    return {
      verificationLevel: row.verification_level,
      hasPublishedEvidence: Boolean(row.source_evidence_id),
      contactType: row.type,
    };
  }

  getBusinessComplianceContext(businessId: string): {
    websiteClassification: SharedWebsiteClassification | null;
    hasActiveServiceOpportunity: boolean;
    hasManualCountryException: boolean;
  } {
    const webRow = this.db
      .prepare<[string], { classification: SharedWebsiteClassification }>(
        `SELECT classification FROM website
         WHERE business_id = ?
         ORDER BY CASE WHEN classification = 'CONFIRMED_OFFICIAL_WEBSITE' THEN 0 ELSE 1 END,
                  updated_at DESC
         LIMIT 1`,
      )
      .get(businessId);
    const oppRow = this.db
      .prepare<[string], { cnt: number }>(
        "SELECT COUNT(*) as cnt FROM opportunity WHERE business_id = ? AND status = 'active'",
      )
      .get(businessId);
    const excRow = this.db
      .prepare<[string], { id: string }>(
        'SELECT id FROM country_lead_exception WHERE business_id = ? AND approved_by_human = 1 LIMIT 1',
      )
      .get(businessId);
    return {
      websiteClassification: webRow?.classification ?? null,
      hasActiveServiceOpportunity: (oppRow?.cnt ?? 0) > 0,
      hasManualCountryException: Boolean(excRow),
    };
  }

  /**
   * Acquires an exclusive SQLite IMMEDIATE lock for sending a single APPROVED draft.
   * Prevents double sends across double-clicks or concurrent IPC invocations.
   */
  acquireSendLock(
    draftId: string,
    idempotencyKey: string,
  ): { acquired: boolean; reason?: string } {
    const tx = this.db.transaction((): { acquired: boolean; reason?: string } => {
      const draft = this.db
        .prepare<[string], DraftSendCheckRow>(
          'SELECT id, business_id, contact_point_id, status, content_hash FROM draft WHERE id = ?',
        )
        .get(draftId);

      if (!draft) {
        return { acquired: false, reason: 'Draft no longer exists.' };
      }
      if (draft.status !== 'APPROVED') {
        return {
          acquired: false,
          reason: `Draft status is "${draft.status}", not APPROVED.`,
        };
      }

      const existingOutbound = this.db
        .prepare<[string], { id: string }>(
          `SELECT id FROM message WHERE draft_id = ? AND direction = 'out' LIMIT 1`,
        )
        .get(draftId);
      if (existingOutbound) {
        return {
          acquired: false,
          reason: 'This draft has already been sent and recorded.',
        };
      }

      const existingLock = this.db
        .prepare<[string], { id: string }>(
          `SELECT id FROM send_attempt WHERE draft_id = ? AND state = 'locked' LIMIT 1`,
        )
        .get(draftId);
      if (existingLock) {
        return {
          acquired: false,
          reason: 'A send attempt is already in progress for this draft.',
        };
      }

      const now = nowIsoUtc();
      this.db
        .prepare(
          `INSERT INTO send_attempt (id, draft_id, idempotency_key, state, error, created_at, updated_at)
           VALUES (?, ?, ?, 'locked', NULL, ?, ?)`,
        )
        .run(newUlid(), draftId, idempotencyKey, now, now);

      this.db
        .prepare(`UPDATE draft SET status = 'SENDING', last_error = NULL, updated_at = ? WHERE id = ?`)
        .run(now, draftId);

      return { acquired: true };
    });

    return tx.immediate();
  }

  recordSendSuccess(input: {
    draftId: string;
    attemptIdempotencyKey: string;
    businessId: string;
    contactPointId: string;
    toAddress: string;
    recipientDomain: string;
    gmailMessageId: string;
    gmailThreadId: string | null;
  }): OutboundMessageRecord {
    const messageId = newUlid();
    const now = nowIsoUtc();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE send_attempt SET state = 'sent', error = NULL, updated_at = ? WHERE idempotency_key = ?`,
        )
        .run(now, input.attemptIdempotencyKey);

      this.db
        .prepare(
          `INSERT INTO message (
             id, draft_id, business_id, contact_point_id, to_address,
             recipient_domain, gmail_message_id, gmail_thread_id, sent_at, direction
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'out')`,
        )
        .run(
          messageId,
          input.draftId,
          input.businessId,
          input.contactPointId,
          input.toAddress,
          input.recipientDomain,
          input.gmailMessageId,
          input.gmailThreadId,
          now,
        );

      this.db
        .prepare(
          `UPDATE draft SET status = 'SENT', last_error = NULL, updated_at = ? WHERE id = ?`,
        )
        .run(now, input.draftId);

      this.db
        .prepare(
          `UPDATE scheduled_send
           SET status = 'sent', last_error = NULL, updated_at = ?
           WHERE draft_id = ? AND status IN ('queued', 'sending')`,
        )
        .run(now, input.draftId);
    });

    tx.immediate();

    this.crmRepo.recordPhase5LifecycleEvent(input.businessId, {
      kind: 'email_sent',
      messageId,
      draftId: input.draftId,
      toAddress: input.toAddress,
      gmailMessageId: input.gmailMessageId,
    });

    return {
      id: messageId,
      draftId: input.draftId,
      businessId: input.businessId,
      contactPointId: input.contactPointId,
      toAddress: input.toAddress,
      recipientDomain: input.recipientDomain,
      gmailMessageId: input.gmailMessageId,
      gmailThreadId: input.gmailThreadId,
      sentAt: now,
      direction: 'out',
    };
  }

  recordSendFailure(input: {
    draftId: string;
    attemptIdempotencyKey: string;
    errorMessage: string;
  }): void {
    const now = nowIsoUtc();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE send_attempt SET state = 'failed', error = ?, updated_at = ? WHERE idempotency_key = ?`,
        )
        .run(input.errorMessage, now, input.attemptIdempotencyKey);

      this.db
        .prepare(
          `UPDATE draft SET status = 'FAILED', last_error = ?, updated_at = ? WHERE id = ?`,
        )
        .run(input.errorMessage, now, input.draftId);

      this.db
        .prepare(
          `UPDATE scheduled_send
           SET status = 'failed', last_error = ?, updated_at = ?
           WHERE draft_id = ? AND status IN ('queued', 'sending')`,
        )
        .run(input.errorMessage, now, input.draftId);
    });

    tx.immediate();
  }
}
