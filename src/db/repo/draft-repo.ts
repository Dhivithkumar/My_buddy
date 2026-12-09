import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  assertDraftEditable,
  canTransitionDraftStatus,
  computeDraftContentHash,
  evaluateApprovalEligibility,
  lintOutreachDraft,
  matchSuppression,
  resolveStatusAfterContentEdit,
  validateDraftClaims,
  validateMultichannelClaims,
  type PreparedDraftBundle,
} from '../../core/outreach';
import type { ProfileSettings } from '../../shared/schemas';
import type {
  DraftClaimRecord,
  DraftRecord,
  OutboundMessageRecord,
  OutboxRowItem,
  ScheduledSendRecord,
  SendAttemptRecord,
  SharedDraftChannel,
  SharedDraftStatus,
  SharedFactStatus,
  SharedOpportunityConfidence,
  SharedVerificationLevel,
  SuppressionRecord,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { CrmRepository } from './crm-repo';
import { invalidateScheduledSendsByDraft } from './scheduled-invalidation';
import { ScheduledSendRepository } from './scheduled-send-repo';
import { SettingRepository } from './setting-repo';
import { evaluateFullOutreachCountryCompliance } from '../../core/outreach/country-policy';

interface DraftRow {
  id: string;
  business_id: string;
  opportunity_id: string | null;
  contact_point_id: string | null;
  channel: SharedDraftChannel;
  tone: string;
  language: string;
  subject: string;
  body: string;
  body_html: string;
  ai_conclusion_id: string | null;
  status: SharedDraftStatus;
  approved_at: string | null;
  content_hash: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

interface DraftClaimJoinedRow {
  id: string;
  draft_id: string;
  text: string;
  fact_id: string;
  approved: number;
  created_at: string;
  fact_key: string | null;
  fact_value_json: string | null;
  fact_status: SharedFactStatus | null;
  fact_confirmed_by: 'rule' | 'human' | null;
  fact_created_at: string | null;
  fact_evidence_ids_json: string | null;
  fact_source_rank: number | null;
  fact_has_conflict: number | null;
}

interface OutboundMessageRow {
  id: string;
  draft_id: string;
  business_id: string;
  contact_point_id: string;
  to_address: string;
  recipient_domain: string;
  gmail_message_id: string | null;
  gmail_thread_id: string | null;
  sent_at: string;
  direction: 'out' | 'in';
}

interface SendAttemptRow {
  id: string;
  draft_id: string;
  idempotency_key: string;
  state: 'locked' | 'sent' | 'failed';
  error: string | null;
  created_at: string;
  updated_at: string;
}

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

function mapDraftRow(row: DraftRow): DraftRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    opportunityId: row.opportunity_id,
    contactPointId: row.contact_point_id,
    channel: row.channel,
    tone: row.tone,
    language: row.language,
    subject: row.subject,
    body: row.body,
    bodyHtml: row.body_html,
    aiConclusionId: row.ai_conclusion_id,
    status: row.status,
    approvedAt: row.approved_at,
    contentHash: row.content_hash,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderHtmlFromPlainBody(plainBody: string): string {
  const paragraphs = plainBody
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const escapedLines = block.split(/\r?\n/).map(escapeHtml).join('<br/>');
      return `<p>${escapedLines}</p>`;
    });
  return [
    '<!doctype html>',
    '<html><body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#111827;">',
    ...paragraphs,
    '</body></html>',
  ].join('');
}

export class DraftRepository {
  private readonly crmRepo: CrmRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.crmRepo = new CrmRepository(db);
  }

  getDraftById(draftId: string): DraftRecord | null {
    const row = this.db
      .prepare<[string], DraftRow>('SELECT * FROM draft WHERE id = ?')
      .get(draftId);
    return row ? mapDraftRow(row) : null;
  }

  getClaimsForDraft(draftId: string): DraftClaimRecord[] {
    const rows = this.db
      .prepare<[string], DraftClaimJoinedRow>(
        `SELECT dc.*, f.key as fact_key, f.value_json as fact_value_json,
                f.status as fact_status, f.confirmed_by as fact_confirmed_by,
                f.created_at as fact_created_at, f.evidence_ids_json as fact_evidence_ids_json,
                f.source_rank as fact_source_rank, f.has_conflict as fact_has_conflict
         FROM draft_claim dc
         LEFT JOIN fact f ON f.id = dc.fact_id
         WHERE dc.draft_id = ?
         ORDER BY dc.created_at ASC`,
      )
      .all(draftId);

    const nowMs = Date.now();
    return rows.map((row) => {
      const createdMs = row.fact_created_at ? Date.parse(row.fact_created_at) : NaN;
      const isStale =
        row.fact_status !== 'verified' &&
        Number.isFinite(createdMs) &&
        nowMs - createdMs > 30 * 24 * 60 * 60 * 1000;

      return {
        id: row.id,
        draftId: row.draft_id,
        text: row.text,
        factId: row.fact_id,
        approved: row.approved === 1,
        createdAt: row.created_at,
        factKey: row.fact_key ?? undefined,
        factValueJson: row.fact_value_json ?? undefined,
        factStatus: row.fact_status ?? undefined,
        factConfirmedBy: row.fact_confirmed_by ?? undefined,
        factCreatedAt: row.fact_created_at ?? undefined,
        evidenceIdsJson: row.fact_evidence_ids_json ?? undefined,
        isStaleOver30Days: isStale,
      };
    });
  }

  savePreparedDraft(input: {
    prepared: PreparedDraftBundle;
    aiConclusionId: string | null;
  }): DraftRecord {
    const draftId = newUlid();
    const now = nowIsoUtc();

    const insertTx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO draft (
             id, business_id, opportunity_id, contact_point_id, channel, tone, language,
             subject, body, body_html, ai_conclusion_id, status, approved_at, content_hash,
             last_error, created_at, updated_at
           ) VALUES (?, ?, ?, ?, 'email', ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?)`,
        )
        .run(
          draftId,
          input.prepared.businessId,
          input.prepared.opportunityId,
          input.prepared.contactPointId,
          input.prepared.tone,
          input.prepared.language,
          input.prepared.subject,
          input.prepared.bodyText,
          input.prepared.bodyHtml,
          input.aiConclusionId,
          input.prepared.status,
          input.prepared.contentHash,
          now,
          now,
        );

      const insertClaim = this.db.prepare(
        `INSERT INTO draft_claim (id, draft_id, text, fact_id, approved, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const claim of input.prepared.claims) {
        insertClaim.run(
          newUlid(),
          draftId,
          claim.claimText,
          claim.factId,
          claim.humanApproved ? 1 : 0,
          now,
        );
      }
    });

    insertTx();
    return this.getDraftById(draftId)!;
  }

  updateDraftContent(input: {
    draftId: string;
    subject: string;
    body: string;
    contactPointId?: string;
  }): DraftRecord {
    const existing = this.getDraftById(input.draftId);
    if (!existing) {
      throw new Error(`Draft not found: ${input.draftId}`);
    }
    assertDraftEditable(existing.status);

    const claims = this.getClaimsForDraft(existing.id);
    const hasPendingClaims = claims.some((claim) => !claim.approved);
    const { nextStatus } = resolveStatusAfterContentEdit(existing.status, hasPendingClaims);

    const nextContactId =
      input.contactPointId !== undefined ? input.contactPointId : existing.contactPointId;
    const recipientRow = nextContactId
      ? this.db
          .prepare<[string, string], { value: string }>(
            'SELECT value FROM contact_point WHERE id = ? AND business_id = ?',
          )
          .get(nextContactId, existing.businessId)
      : undefined;

    if (input.contactPointId !== undefined && !recipientRow) {
      throw new Error('Selected contact point does not belong to this business.');
    }

    const bodyHtml = renderHtmlFromPlainBody(input.body);
    const contentHash = computeDraftContentHash(
      input.subject,
      input.body,
      bodyHtml,
      recipientRow?.value ?? null,
    );
    const now = nowIsoUtc();

    this.db
      .prepare(
        `UPDATE draft
         SET subject = ?,
             body = ?,
             body_html = ?,
             contact_point_id = ?,
             status = ?,
             approved_at = NULL,
             content_hash = ?,
             last_error = NULL,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.subject.trim(),
        input.body.trim(),
        bodyHtml,
        nextContactId,
        nextStatus,
        contentHash,
        now,
        existing.id,
      );

    invalidateScheduledSendsByDraft(
      this.db,
      existing.id,
      'Draft content or recipient contact changed after confirmation.',
    );

    return this.getDraftById(existing.id)!;
  }

  setClaimDecision(input: {
    claimId: string;
    action: 'approve' | 'unapprove' | 'remove';
  }): { draft: DraftRecord; claims: DraftClaimRecord[] } {
    const claimRow = this.db
      .prepare<[string], { id: string; draft_id: string }>(
        'SELECT id, draft_id FROM draft_claim WHERE id = ?',
      )
      .get(input.claimId);
    if (!claimRow) {
      throw new Error(`Claim not found: ${input.claimId}`);
    }

    const draft = this.getDraftById(claimRow.draft_id);
    if (!draft) {
      throw new Error(`Draft not found: ${claimRow.draft_id}`);
    }
    assertDraftEditable(draft.status);

    const now = nowIsoUtc();
    if (input.action === 'remove') {
      this.db.prepare('DELETE FROM draft_claim WHERE id = ?').run(claimRow.id);
    } else {
      const nextApproved = input.action === 'approve' ? 1 : 0;
      this.db
        .prepare('UPDATE draft_claim SET approved = ? WHERE id = ?')
        .run(nextApproved, claimRow.id);
    }

    const updatedClaims = this.getClaimsForDraft(draft.id);
    const hasUnapproved = updatedClaims.some((c) => !c.approved);
    const nextStatus: SharedDraftStatus =
      draft.status === 'APPROVED' && (input.action !== 'approve' || hasUnapproved)
        ? hasUnapproved
          ? 'AWAITING_APPROVAL'
          : 'DRAFT'
        : hasUnapproved && draft.status === 'DRAFT'
          ? 'AWAITING_APPROVAL'
          : draft.status;

    this.db
      .prepare(
        `UPDATE draft
         SET status = ?,
             approved_at = CASE WHEN ? = 'APPROVED' THEN approved_at ELSE NULL END,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(nextStatus, nextStatus, now, draft.id);

    if (nextStatus !== 'APPROVED' || input.action !== 'approve') {
      invalidateScheduledSendsByDraft(
        this.db,
        draft.id,
        'Draft claim approval changed after confirmation.',
      );
    }

    return {
      draft: this.getDraftById(draft.id)!,
      claims: updatedClaims,
    };
  }

  approveDraft(draftId: string, profile: ProfileSettings): DraftRecord {
    const item = this.getOutboxRow(draftId, profile);
    if (!item) {
      throw new Error(`Draft not found: ${draftId}`);
    }
    if (item.draft.channel !== 'email') {
      throw new Error(
        `Only email drafts can be approved for Gmail sending (channel: ${item.draft.channel}).`,
      );
    }

    const facts = this.db
      .prepare<
        [string],
        {
          id: string;
          key: string;
          value_json: string;
          status: 'observed' | 'verified' | 'superseded' | 'rejected';
          evidence_ids_json: string;
          source_rank: number;
          has_conflict: number;
          created_at: string;
        }
      >('SELECT id, key, value_json, status, evidence_ids_json, source_rank, has_conflict, created_at FROM fact WHERE business_id = ?')
      .all(item.draft.businessId)
      .map((f) => ({
        id: f.id,
        key: f.key,
        valueJson: f.value_json,
        status: f.status,
        evidenceIdsJson: f.evidence_ids_json,
        sourceRank: f.source_rank,
        hasConflict: f.has_conflict === 1,
        createdAt: f.created_at,
      }));

    const claimValidation = validateDraftClaims({
      claims: item.claims.map((c) => ({
        id: c.id,
        claimText: c.text,
        factId: c.factId,
        humanApproved: c.approved,
      })),
      facts,
      bodyText: item.draft.body,
      nowIso: nowIsoUtc(),
    });

    const decision = evaluateApprovalEligibility({
      currentStatus: item.draft.status,
      lint: item.lint,
      claimValidation,
    });

    if (!decision.canApprove) {
      throw new Error(decision.reasons[0] ?? 'Draft is not ready for approval.');
    }

    if (!item.recipientEmail) {
      throw new Error('Select a verified email contact before approving this draft.');
    }

    const now = nowIsoUtc();
    const contentHash = computeDraftContentHash(
      item.draft.subject,
      item.draft.body,
      item.draft.bodyHtml,
      item.recipientEmail,
    );

    this.db
      .prepare(
        `UPDATE draft
         SET status = 'APPROVED',
             approved_at = ?,
             content_hash = ?,
             last_error = NULL,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(now, contentHash, now, item.draft.id);

    this.crmRepo.recordPhase5LifecycleEvent(item.draft.businessId, {
      kind: 'draft_approved',
      draftId: item.draft.id,
      approvedAt: now,
      subject: item.draft.subject,
    });

    return this.getDraftById(item.draft.id)!;
  }

  rejectDraft(draftId: string): DraftRecord {
    const existing = this.getDraftById(draftId);
    if (!existing) {
      throw new Error(`Draft not found: ${draftId}`);
    }
    if (!canTransitionDraftStatus(existing.status, 'REJECTED')) {
      throw new Error(`Cannot reject draft in status "${existing.status}".`);
    }
    const now = nowIsoUtc();
    this.db
      .prepare(
        `UPDATE draft SET status = 'REJECTED', approved_at = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(now, existing.id);
    invalidateScheduledSendsByDraft(this.db, existing.id, 'Draft was rejected.');
    return this.getDraftById(existing.id)!;
  }

  listDraftsForBusiness(businessId: string, profile: ProfileSettings): OutboxRowItem[] {
    const rows = this.db
      .prepare<[string], DraftRow>(
        'SELECT * FROM draft WHERE business_id = ? ORDER BY updated_at DESC, created_at DESC',
      )
      .all(businessId);
    return rows
      .map((row) => this.hydrateOutboxRow(mapDraftRow(row), profile))
      .filter((item): item is OutboxRowItem => item !== null);
  }

  getOutboxRow(draftId: string, profile: ProfileSettings): OutboxRowItem | null {
    const draft = this.getDraftById(draftId);
    if (!draft) {
      return null;
    }
    return this.hydrateOutboxRow(draft, profile);
  }

  saveMultichannelDraft(input: {
    businessId: string;
    opportunityId: string | null;
    contactPointId: string | null;
    channel: 'whatsapp' | 'call';
    tone: string;
    language: string;
    subject: string;
    body: string;
    claims: ReadonlyArray<{ claimText: string; factId: string }>;
  }): DraftRecord {
    const activeFacts = this.db
      .prepare<
        [string],
        {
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
      >('SELECT * FROM fact WHERE business_id = ?')
      .all(input.businessId)
      .map((f) => ({
        id: f.id,
        businessId: f.business_id,
        key: f.key,
        valueJson: f.value_json,
        status: f.status,
        evidenceIdsJson: f.evidence_ids_json,
        confirmedBy: f.confirmed_by,
        sourceRank: f.source_rank,
        supersededById: f.superseded_by_id,
        hasConflict: f.has_conflict === 1,
        createdAt: f.created_at,
      }));

    const claimValidation = validateMultichannelClaims(
      input.claims.map((c, idx) => ({
        id: `mc_${idx}`,
        claimText: c.claimText,
        factId: c.factId,
        humanApproved: true,
      })),
      activeFacts,
    );
    if (!claimValidation.valid) {
      throw new Error(claimValidation.reason ?? 'Unsupported multichannel draft claim.');
    }

    const draftId = newUlid();
    const now = nowIsoUtc();
    const bodyHtml = renderHtmlFromPlainBody(input.body);
    const contentHash = computeDraftContentHash(
      input.subject,
      input.body,
      bodyHtml,
      null,
    );

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO draft (
             id, business_id, opportunity_id, contact_point_id, channel, tone, language,
             subject, body, body_html, ai_conclusion_id, status, approved_at, content_hash,
             last_error, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'DRAFT', NULL, ?, NULL, ?, ?)`,
        )
        .run(
          draftId,
          input.businessId,
          input.opportunityId,
          input.contactPointId,
          input.channel,
          input.tone,
          input.language,
          input.subject.trim(),
          input.body.trim(),
          bodyHtml,
          contentHash,
          now,
          now,
        );

      const insertClaim = this.db.prepare(
        `INSERT INTO draft_claim (id, draft_id, text, fact_id, approved, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
      );
      for (const claim of input.claims) {
        insertClaim.run(newUlid(), draftId, claim.claimText, claim.factId, now);
      }
    });

    tx();
    return this.getDraftById(draftId)!;
  }

  updateLocalMultichannelDraft(input: { draftId: string; body: string }): DraftRecord {
    const existing = this.getDraftById(input.draftId);
    if (!existing) {
      throw new Error(`Draft not found: ${input.draftId}`);
    }
    if (existing.channel !== 'whatsapp' && existing.channel !== 'call') {
      throw new Error('Use standard email draft editing for email drafts.');
    }
    const trimmedBody = input.body.trim();
    if (!trimmedBody) {
      throw new Error('Draft text cannot be empty.');
    }
    const now = nowIsoUtc();
    const bodyHtml = renderHtmlFromPlainBody(trimmedBody);
    const contentHash = computeDraftContentHash(existing.subject, trimmedBody, bodyHtml, null);
    this.db
      .prepare(
        `UPDATE draft
         SET body = ?,
             body_html = ?,
             content_hash = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(trimmedBody, bodyHtml, contentHash, now, existing.id);
    return this.getDraftById(existing.id)!;
  }

  listOutbox(
    tab: 'awaiting_approval' | 'approved' | 'scheduled' | 'sent' | 'failed' | 'suppressed' | 'all',
    profile: ProfileSettings,
  ): OutboxRowItem[] {
    const rows = this.db
      .prepare<[], DraftRow>(
        "SELECT * FROM draft WHERE channel = 'email' ORDER BY updated_at DESC, created_at DESC LIMIT 300",
      )
      .all();

    const items: OutboxRowItem[] = [];
    for (const row of rows) {
      const hydrated = this.hydrateOutboxRow(mapDraftRow(row), profile);
      if (!hydrated) {
        continue;
      }

      if (tab === 'all') {
        items.push(hydrated);
      } else if (tab === 'awaiting_approval') {
        if (hydrated.draft.status === 'DRAFT' || hydrated.draft.status === 'AWAITING_APPROVAL') {
          items.push(hydrated);
        }
      } else if (tab === 'approved') {
        if (
          hydrated.draft.status === 'APPROVED' ||
          hydrated.draft.status === 'SENDING'
        ) {
          items.push(hydrated);
        }
      } else if (tab === 'scheduled') {
        if (hydrated.scheduledSend !== null && hydrated.scheduledSend !== undefined) {
          items.push(hydrated);
        }
      } else if (tab === 'sent') {
        if (hydrated.draft.status === 'SENT') {
          items.push(hydrated);
        }
      } else if (tab === 'failed') {
        if (hydrated.draft.status === 'FAILED') {
          items.push(hydrated);
        }
      } else if (tab === 'suppressed') {
        if (hydrated.suppressedReason !== null) {
          items.push(hydrated);
        }
      }
    }
    return items;
  }

  private hydrateOutboxRow(draft: DraftRecord, profile: ProfileSettings): OutboxRowItem | null {
    const bizRow = this.db
      .prepare<
        [string],
        {
          id: string;
          display_name: string;
          country_code: string | null;
          registrable_domain: string | null;
          primary_phone_e164: string | null;
          do_not_contact: number;
          entity_legal_kind: 'company' | 'sole_trader' | 'unknown';
          entity_legal_verified_by_human: number;
        }
      >(
        `SELECT id, display_name, country_code, registrable_domain, primary_phone_e164,
                do_not_contact, entity_legal_kind, entity_legal_verified_by_human
         FROM business WHERE id = ?`,
      )
      .get(draft.businessId);
    if (!bizRow) {
      return null;
    }

    const contactRow = draft.contactPointId
      ? this.db
          .prepare<
            [string],
            {
              value: string;
              type: 'email' | 'phone' | 'whatsapp' | 'social' | 'contact_page';
              source_evidence_id: string | null;
              verification_level: SharedVerificationLevel;
            }
          >(
            'SELECT value, type, source_evidence_id, verification_level FROM contact_point WHERE id = ?',
          )
          .get(draft.contactPointId)
      : undefined;

    const oppRow = draft.opportunityId
      ? this.db
          .prepare<[string], { title: string; confidence: SharedOpportunityConfidence }>(
            'SELECT title, confidence FROM opportunity WHERE id = ?',
          )
          .get(draft.opportunityId)
      : undefined;

    const claims = this.getClaimsForDraft(draft.id);
    const lint = lintOutreachDraft({
      subject: draft.subject,
      bodyText: draft.body,
      recipientEmail: contactRow?.value ?? null,
      profile,
    });

    const suppressions = this.db
      .prepare<[], { id: string; value_norm: string; entity_type: 'email' | 'domain' | 'phone'; reason: SuppressionRecord['reason']; source_ref: string | null; created_at: string }>(
        'SELECT * FROM suppression',
      )
      .all()
      .map((s) => ({
        id: s.id,
        valueNorm: s.value_norm,
        entityType: s.entity_type,
        reason: s.reason,
        sourceRef: s.source_ref,
        createdAt: s.created_at,
      }));

    const suppressionMatch = matchSuppression(
      {
        email: contactRow?.value ?? null,
        domain: bizRow.registrable_domain,
        phone: bizRow.primary_phone_e164,
        businessDoNotContact: bizRow.do_not_contact === 1,
      },
      suppressions,
    );

    const recentSentRow = bizRow.registrable_domain
      ? this.db
          .prepare<[string, string], { sent_at: string }>(
            `SELECT sent_at FROM message
             WHERE direction = 'out' AND (business_id = ? OR recipient_domain = ?)
             ORDER BY sent_at DESC LIMIT 1`,
          )
          .get(draft.businessId, bizRow.registrable_domain)
      : this.db
          .prepare<[string], { sent_at: string }>(
            `SELECT sent_at FROM message
             WHERE direction = 'out' AND business_id = ?
             ORDER BY sent_at DESC LIMIT 1`,
          )
          .get(draft.businessId);

    const recentContactSentAt = recentSentRow?.sent_at ?? null;
    const alreadyContacted90Days =
      recentContactSentAt !== null &&
      Date.now() - Date.parse(recentContactSentAt) < NINETY_DAYS_MS;

    const outMsgRow = this.db
      .prepare<[string], OutboundMessageRow>(
        `SELECT * FROM message WHERE draft_id = ? AND direction = 'out' LIMIT 1`,
      )
      .get(draft.id);

    const attemptRow = this.db
      .prepare<[string], SendAttemptRow>(
        `SELECT * FROM send_attempt WHERE draft_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(draft.id);

    const outboundMessage: OutboundMessageRecord | null = outMsgRow
      ? {
          id: outMsgRow.id,
          draftId: outMsgRow.draft_id,
          businessId: outMsgRow.business_id,
          contactPointId: outMsgRow.contact_point_id,
          toAddress: outMsgRow.to_address,
          recipientDomain: outMsgRow.recipient_domain,
          gmailMessageId: outMsgRow.gmail_message_id,
          gmailThreadId: outMsgRow.gmail_thread_id,
          sentAt: outMsgRow.sent_at,
          direction: outMsgRow.direction,
        }
      : null;

    const latestSendAttempt: SendAttemptRecord | null = attemptRow
      ? {
          id: attemptRow.id,
          draftId: attemptRow.draft_id,
          idempotencyKey: attemptRow.idempotency_key,
          state: attemptRow.state,
          error: attemptRow.error,
          createdAt: attemptRow.created_at,
          updatedAt: attemptRow.updated_at,
        }
      : null;

    const scheduledRepo = new ScheduledSendRepository(this.db);
    const scheduledSend: ScheduledSendRecord | null = scheduledRepo.getByDraftId(draft.id);
    const settingRepo = new SettingRepository(this.db);
    const policy = settingRepo.getCountryCompliancePolicy();
    const limitsConfig = settingRepo.getOutreachLimitsConfig();
    const countryException = scheduledRepo.getCountryLeadException(draft.businessId);
    const oppCntRow = this.db
      .prepare<[string], { cnt: number }>(
        "SELECT COUNT(*) as cnt FROM opportunity WHERE business_id = ? AND status = 'active'",
      )
      .get(draft.businessId);

    const compliance = evaluateFullOutreachCountryCompliance({
      countryCode: bizRow.country_code,
      policy,
      allowedCountries: limitsConfig.allowedCountries,
      entityLegalKind: bizRow.entity_legal_kind ?? 'unknown',
      entityLegalVerifiedByHuman: bizRow.entity_legal_verified_by_human === 1,
      contactType: contactRow?.type ?? null,
      contactEmail: contactRow?.value ?? null,
      contactVerificationLevel: contactRow?.verification_level ?? null,
      contactHasPublishedEvidence: Boolean(contactRow?.source_evidence_id),
      hasActiveServiceOpportunity: (oppCntRow?.cnt ?? 0) > 0,
      hasManualCountryException: Boolean(countryException),
    });

    return {
      draft,
      businessName: bizRow.display_name,
      businessCountryCode: bizRow.country_code,
      recipientEmail: contactRow?.value ?? null,
      contactVerificationLevel: contactRow?.verification_level ?? null,
      opportunityTitle: oppRow?.title ?? null,
      opportunityConfidence: oppRow?.confidence ?? null,
      claims,
      lint,
      alreadyContacted90Days,
      recentContactSentAt,
      suppressedReason: suppressionMatch.reason,
      outboundMessage,
      latestSendAttempt,
      scheduledSend,
      complianceStatus: {
        countryCode: compliance.normalizedCountry,
        tier: compliance.tier,
        allowedToSend: compliance.allowedToSend,
        requiresManualReview: compliance.requiresManualReview,
        reason: compliance.reason,
      },
    };
  }
}
