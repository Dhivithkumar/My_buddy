import crypto from 'node:crypto';
import { evaluateCountryAndContactCompliance } from '../../core/compliance/countries';
import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  computeSendWindowBounds,
  evaluateSendPreconditions,
  executeGuardedSend,
  extractDomainFromEmail,
  GMAIL_SEND_SCOPE,
  resolveRecipientTimezone,
  type SendGuardEvaluationInput,
} from '../../core/outreach';
import type { SqliteDatabase } from '../../db/client';
import { AuditRepository } from '../../db/repo/audit-repo';
import { BusinessRepository } from '../../db/repo/business-repo';
import { DraftRepository } from '../../db/repo/draft-repo';
import { FactRepository } from '../../db/repo/fact-repo';
import { OutreachRepository } from '../../db/repo/outreach-repo';
import { ScheduledSendRepository } from '../../db/repo/scheduled-send-repo';
import { SettingRepository } from '../../db/repo/setting-repo';
import { SuppressionRepository } from '../../db/repo/suppression-repo';
import { ProfileSettingsSchema } from '../../shared/schemas';
import type {
  DraftSendConfirmationTicket,
  OutboundMessageRecord,
  ScheduledSendRecord,
} from '../../shared/types';
import { sendGmailRawMessage } from './client';
import { refreshGmailAccessToken } from './oauth';
import type { MainSecretVault } from './token-store';
import { GmailAuthError } from './types';

interface PendingConfirmationEntry {
  draftId: string;
  contentHash: string;
  confirmToken: string;
  expiresAtIso: string;
}

const CONFIRM_TICKET_TTL_MS = 5 * 60 * 1000;

export class MainGmailSender {
  private readonly auditRepo: AuditRepository;
  private readonly businessRepo: BusinessRepository;
  private readonly draftRepo: DraftRepository;
  private readonly factRepo: FactRepository;
  private readonly outreachRepo: OutreachRepository;
  private readonly scheduledRepo: ScheduledSendRepository;
  private readonly settingRepo: SettingRepository;
  private readonly suppressionRepo: SuppressionRepository;
  private readonly tickets = new Map<string, PendingConfirmationEntry>();

  constructor(
    private readonly db: SqliteDatabase,
    private readonly secretVault: MainSecretVault,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.auditRepo = new AuditRepository(db);
    this.businessRepo = new BusinessRepository(db);
    this.draftRepo = new DraftRepository(db);
    this.factRepo = new FactRepository(db);
    this.outreachRepo = new OutreachRepository(db);
    this.scheduledRepo = new ScheduledSendRepository(db);
    this.settingRepo = new SettingRepository(db);
    this.suppressionRepo = new SuppressionRepository(db);
  }

  requestSendConfirmation(draftId: string): DraftSendConfirmationTicket {
    const profile = this.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
    const item = this.draftRepo.getOutboxRow(draftId, profile);
    if (!item) {
      throw new Error(`Draft not found: ${draftId}`);
    }
    if (item.draft.channel !== 'email') {
      throw new Error(
        `Gmail sending and scheduling are strictly restricted to email drafts (received channel: ${item.draft.channel}).`,
      );
    }
    if (item.draft.status !== 'APPROVED') {
      throw new Error(
        `Draft must be approved before requesting send confirmation (status: ${item.draft.status}).`,
      );
    }
    if (!item.recipientEmail) {
      throw new Error('Draft does not have a valid verified recipient email address.');
    }
    if (item.suppressedReason) {
      throw new Error(`Recipient is suppressed (${item.suppressedReason}) and cannot be contacted.`);
    }

    const limitsConfig = this.settingRepo.getOutreachLimitsConfig();
    const limits = this.outreachRepo.getSendLimitsStatus(limitsConfig);

    const confirmToken = crypto.randomBytes(24).toString('base64url');
    const expiresAtIso = new Date(Date.now() + CONFIRM_TICKET_TTL_MS).toISOString();

    this.tickets.set(draftId, {
      draftId,
      contentHash: item.draft.contentHash,
      confirmToken,
      expiresAtIso,
    });

    return {
      draftId: item.draft.id,
      contentHash: item.draft.contentHash,
      confirmToken,
      expiresAt: expiresAtIso,
      toAddress: item.recipientEmail,
      subject: item.draft.subject,
      renderedPlainBody: item.draft.body,
      renderedHtmlBody: item.draft.bodyHtml,
      alreadyContacted90Days: item.alreadyContacted90Days,
      recentContactSentAt: item.recentContactSentAt,
      sendsRemainingToday: limits.sendsRemainingToday,
    };
  }

  private async resolveValidAccessToken(): Promise<{
    accessToken: string;
    scopes: string[];
  }> {
    const gmailMeta = this.settingRepo.getGmailMeta();
    const tokens = this.secretVault.getGmailTokens();
    if (!gmailMeta.connected || !tokens) {
      throw new GmailAuthError('Gmail is not connected.', true);
    }

    const scopes = (tokens.scope || gmailMeta.scope || GMAIL_SEND_SCOPE)
      .split(/\s+/)
      .filter(Boolean);

    if (tokens.expiresAtMs > Date.now() + 60_000) {
      return { accessToken: tokens.accessToken, scopes };
    }

    if (!tokens.refreshToken) {
      this.settingRepo.updateGmailMeta({
        needsReauth: true,
        lastError: 'Gmail session expired and no refresh token is stored.',
      });
      throw new GmailAuthError('Gmail session expired; reconnect Gmail in Settings.', true);
    }

    try {
      const refreshed = await refreshGmailAccessToken({
        config: {
          clientId: gmailMeta.clientId,
          clientSecret: this.secretVault.getGmailClientSecret(),
        },
        refreshToken: tokens.refreshToken,
        fetchImpl: this.fetchImpl,
      });
      this.secretVault.setGmailTokens(refreshed);
      this.settingRepo.updateGmailMeta({
        connected: true,
        needsReauth: false,
        lastError: null,
        scope: refreshed.scope,
      });
      return {
        accessToken: refreshed.accessToken,
        scopes: refreshed.scope.split(/\s+/).filter(Boolean),
      };
    } catch (err) {
      const isReauth = err instanceof GmailAuthError ? err.needsReauth : true;
      const msg = err instanceof Error ? err.message : String(err);
      this.settingRepo.updateGmailMeta({
        needsReauth: isReauth,
        lastError: msg,
      });
      throw err;
    }
  }

  private buildGuardContext(params: {
    draftId: string;
    nowIso: string;
    acknowledgeRecentContact: boolean;
    gmailConnected: boolean;
    gmailScopes: string[];
    ticket?: PendingConfirmationEntry | null;
    submittedConfirmToken?: string;
    scheduled?: ScheduledSendRecord | null;
  }): {
    guardInput: SendGuardEvaluationInput;
    businessName: string;
    businessId: string;
    contactPointId: string | null;
    profile: ReturnType<typeof ProfileSettingsSchema.parse>;
  } {
    const profile = this.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
    const item = this.draftRepo.getOutboxRow(params.draftId, profile);
    if (!item) {
      throw new Error(`Draft not found: ${params.draftId}`);
    }
    if (item.draft.channel !== 'email') {
      throw new Error(
        `Gmail sending and scheduling are strictly restricted to email drafts (received channel: ${item.draft.channel}).`,
      );
    }
    const business = this.businessRepo.getById(item.draft.businessId);
    if (!business || business.mergedIntoId) {
      throw new Error('Target business no longer exists or was merged.');
    }

    const limitsConfig = this.settingRepo.getOutreachLimitsConfig();
    const limits = this.outreachRepo.getSendLimitsStatus(limitsConfig);
    const contactDetails = this.outreachRepo.getContactSendDetails(item.draft.contactPointId);
    const complianceContext = this.outreachRepo.getBusinessComplianceContext(business.id);
    const countryCompliancePolicy = this.settingRepo.getCountryCompliancePolicy();
    const suppressions = this.suppressionRepo.listAll();
    const facts = this.factRepo.listByBusiness(business.id).map((f) => ({
      id: f.id,
      key: f.key,
      valueJson: f.valueJson,
      status: f.status,
      evidenceIdsJson: f.evidenceIdsJson,
      sourceRank: f.sourceRank,
      hasConflict: f.hasConflict,
      createdAt: f.createdAt,
    }));

    const domainForCheck =
      extractDomainFromEmail(item.recipientEmail) ?? business.registrableDomain;
    const lastContactedAt = this.outreachRepo.getLastContactedAt(business.id, domainForCheck);

    const guardInput: SendGuardEvaluationInput = {
      draft: {
        id: item.draft.id,
        businessId: item.draft.businessId,
        toEmail: item.recipientEmail,
        subject: item.draft.subject,
        bodyText: item.draft.body,
        bodyHtml: item.draft.bodyHtml,
        status: item.draft.status,
        contentHash: item.draft.contentHash,
      },
      confirmTicket: params.ticket
        ? {
            draftId: params.ticket.draftId,
            contentHash: params.ticket.contentHash,
            expiresAt: params.ticket.expiresAtIso,
          }
        : null,
      submittedConfirmToken: params.submittedConfirmToken ?? '',
      expectedConfirmToken: params.ticket?.confirmToken ?? null,
      scheduledAuthorization: params.scheduled
        ? {
            id: params.scheduled.id,
            approvedContentHash: params.scheduled.approvedContentHash,
            authorizedContactPointId: params.scheduled.authorizedContactPointId,
            authorizedToEmail: params.scheduled.authorizedToEmail,
            authorizedCountryCode: params.scheduled.authorizedCountryCode,
            authorizedCountryPolicyTier: params.scheduled.authorizedCountryPolicyTier,
            authorizedTimezone: params.scheduled.authorizedTimezone,
            authorizedLegalVerified: params.scheduled.authorizedLegalVerified,
            userConfirmedAt: params.scheduled.userConfirmedAt,
            recipientTimezone: params.scheduled.recipientTimezone,
            timezoneConfidence: params.scheduled.timezoneConfidence,
            windowStartUtc: params.scheduled.nextWindowStartUtc,
            windowEndUtc: params.scheduled.nextWindowEndUtc,
          }
        : null,
      gmailConnected: params.gmailConnected,
      gmailScopes: params.gmailScopes,
      businessCountryCode: business.countryCode,
      businessDoNotContact: business.doNotContact,
      entityLegalKind: business.entityLegalKind ?? 'unknown',
      entityLegalVerifiedByHuman: Boolean(business.entityLegalVerifiedByHuman),
      websiteDomain: business.registrableDomain,
      websiteClassification: complianceContext.websiteClassification,
      businessPhone: business.primaryPhoneE164,
      contactPointId: item.draft.contactPointId,
      contactType: contactDetails.contactType,
      contactVerificationLevel: contactDetails.verificationLevel,
      contactHasPublishedEvidence: contactDetails.hasPublishedEvidence,
      hasActiveServiceOpportunity: complianceContext.hasActiveServiceOpportunity,
      hasManualCountryException: complianceContext.hasManualCountryException,
      countryCompliancePolicy,
      suppressions,
      claims: item.claims.map((c) => ({
        id: c.id,
        claimText: c.text,
        factId: c.factId,
        humanApproved: c.approved,
      })),
      facts,
      limits,
      lastBusinessContactedAtIso: lastContactedAt,
      acknowledgeRecentContact: params.acknowledgeRecentContact,
      profile,
      nowIso: params.nowIso,
    };

    return {
      guardInput,
      businessName: business.displayName,
      businessId: business.id,
      contactPointId: item.draft.contactPointId,
      profile,
    };
  }

  private async runTransportSend(params: {
    guardInput: SendGuardEvaluationInput;
    businessId: string;
    businessName: string;
    contactPointId: string | null;
    profile: ReturnType<typeof ProfileSettingsSchema.parse>;
    accessToken: string;
    actor: 'human' | 'system';
  }): Promise<{ message: OutboundMessageRecord; warnings: string[] }> {
    const preview = evaluateSendPreconditions(params.guardInput);
    if (!preview.allowed) {
      throw new Error(preview.blockers[0] ?? 'Send blocked by safety checks.');
    }

    if (!params.contactPointId || !preview.normalizedToEmail) {
      throw new Error('Missing verified recipient contact reference.');
    }

    const idempotencyKey = `send_${params.guardInput.draft.id}_${newUlid()}`;
    let recordedMessage: OutboundMessageRecord | null = null;

    const result = await executeGuardedSend({
      guardInput: params.guardInput,
      acquireSendLock: (draftId, key) => this.outreachRepo.acquireSendLock(draftId, key),
      transportSend: async (rawBase64Url) =>
        sendGmailRawMessage({
          accessToken: params.accessToken,
          rawBase64Url,
          fetchImpl: this.fetchImpl,
        }),
      recordSuccess: (success) => {
        recordedMessage = this.outreachRepo.recordSendSuccess({
          draftId: success.draftId,
          attemptIdempotencyKey: success.attemptIdempotencyKey,
          businessId: params.businessId,
          contactPointId: params.contactPointId!,
          toAddress: preview.normalizedToEmail!,
          recipientDomain: preview.normalizedDomain ?? 'unknown',
          gmailMessageId: success.providerMessageId,
          gmailThreadId: success.threadId,
        });
        this.tickets.delete(success.draftId);
        this.auditRepo.record({
          actor: params.actor,
          action: 'outreach.sent',
          entity: 'draft',
          entityId: success.draftId,
          after: {
            providerMessageId: success.providerMessageId,
            toAddress: preview.normalizedToEmail,
            rawMimeBytes: success.rawMimeByteCount,
          },
        });
      },
      recordFailure: (failure) => {
        this.outreachRepo.recordSendFailure({
          draftId: failure.draftId,
          attemptIdempotencyKey: failure.attemptIdempotencyKey,
          errorMessage: failure.errorMessage,
        });
        this.auditRepo.record({
          actor: 'system',
          action: 'outreach.send_failed',
          entity: 'draft',
          entityId: failure.draftId,
          after: { error: failure.errorMessage },
        });
      },
      fromName: params.profile.yourName || params.profile.businessName || null,
      fromEmail: params.profile.email,
      toName: params.businessName,
      idempotencyKey,
    });

    if (!result.sent || !recordedMessage) {
      throw new Error(result.errorMessage ?? 'Failed to send email.');
    }

    return {
      message: recordedMessage,
      warnings: result.warnings,
    };
  }

  async confirmAndSend(input: {
    draftId: string;
    confirmToken: string;
    acknowledgeRecentContact?: boolean;
  }): Promise<{
    message: OutboundMessageRecord;
    warnings: string[];
  }> {
    if (this.settingRepo.getGlobalSendingPaused()) {
      throw new Error(
        'All sending is currently paused globally. Resume sending in the header bar before sending.',
      );
    }

    const ticket = this.tickets.get(input.draftId) ?? null;
    const gmailMeta = this.settingRepo.getGmailMeta();
    let accessToken = '';
    let scopes: string[] = [];

    if (gmailMeta.connected) {
      const auth = await this.resolveValidAccessToken();
      accessToken = auth.accessToken;
      scopes = auth.scopes;
    }

    const ctx = this.buildGuardContext({
      draftId: input.draftId,
      nowIso: nowIsoUtc(),
      acknowledgeRecentContact: Boolean(input.acknowledgeRecentContact),
      gmailConnected: gmailMeta.connected && Boolean(accessToken),
      gmailScopes: scopes,
      ticket,
      submittedConfirmToken: input.confirmToken,
    });

    return this.runTransportSend({
      guardInput: ctx.guardInput,
      businessId: ctx.businessId,
      businessName: ctx.businessName,
      contactPointId: ctx.contactPointId,
      profile: ctx.profile,
      accessToken,
      actor: 'human',
    });
  }

  /**
   * Captures durable human authorization after the explicit preview confirmation dialog,
   * validating country compliance & coordinate-based timezone before queueing for 09:30–11:30.
   */
  authorizeAndQueueScheduledSend(input: {
    draftId: string;
    confirmToken: string;
    acknowledgeRecentContact?: boolean;
    nowIso?: string;
  }): ScheduledSendRecord {
    const ticket = this.tickets.get(input.draftId) ?? null;
    const nowIso = input.nowIso ?? nowIsoUtc();
    const ctx = this.buildGuardContext({
      draftId: input.draftId,
      nowIso,
      acknowledgeRecentContact: Boolean(input.acknowledgeRecentContact),
      gmailConnected: true,
      gmailScopes: [GMAIL_SEND_SCOPE],
      ticket,
      submittedConfirmToken: input.confirmToken,
    });

    // Exclude daily-cap & min-spacing from queueing check (evaluated at actual send time)
    const queueCheckInput: SendGuardEvaluationInput = {
      ...ctx.guardInput,
      limits: {
        ...ctx.guardInput.limits,
        sendsToday: 0,
        sendsRemainingToday: ctx.guardInput.limits.dailySendCap,
        lastSentAt: null,
      },
    };
    const business = this.businessRepo.getById(ctx.businessId)!;
    const tzResolution =
      business.timezoneConfidence === 'high' && business.ianaTimezone
        ? {
            ianaTimezone: business.ianaTimezone,
            confidence: 'high' as const,
            reason: null,
          }
        : resolveRecipientTimezone({ lat: business.lat, lon: business.lon });

    const compliance = evaluateCountryAndContactCompliance({
      countryCode: business.countryCode,
      policy: ctx.guardInput.countryCompliancePolicy,
      allowedCountries: ctx.guardInput.limits.allowedCountries,
      entityLegalKind: business.entityLegalKind ?? 'unknown',
      entityLegalVerifiedByHuman: Boolean(business.entityLegalVerifiedByHuman),
      websiteClassification: ctx.guardInput.websiteClassification,
      contactType: ctx.guardInput.contactType,
      contactEmail: ctx.guardInput.draft.toEmail,
      contactSourceOrigin: ctx.guardInput.contactSourceOrigin,
      contactVerificationLevel: ctx.guardInput.contactVerificationLevel,
      contactHasPublishedEvidence: ctx.guardInput.contactHasPublishedEvidence,
      hasActiveServiceOpportunity: ctx.guardInput.hasActiveServiceOpportunity,
      hasManualCountryException: ctx.guardInput.hasManualCountryException,
    });

    // Always verify confirmation ticket, claims, lint, suppression, and recipient email
    const preflight = evaluateSendPreconditions(queueCheckInput);
    const nonCountryNonTzBlockers = preflight.blockers.filter(
      (b) => b !== compliance.reason,
    );
    if (nonCountryNonTzBlockers.length > 0) {
      throw new Error(nonCountryNonTzBlockers[0]);
    }

    const holdReason =
      !compliance.allowedToSend
        ? compliance.reason
        : tzResolution.confidence !== 'high' || !tzResolution.ianaTimezone
          ? tzResolution.reason
          : null;

    const bounds =
      !holdReason && tzResolution.ianaTimezone
        ? computeSendWindowBounds(tzResolution.ianaTimezone, nowIso)
        : null;

    this.tickets.delete(input.draftId);

    return this.scheduledRepo.upsertScheduledSend({
      draftId: input.draftId,
      businessId: ctx.businessId,
      recipientTimezone: tzResolution.ianaTimezone,
      timezoneConfidence: tzResolution.confidence,
      status: holdReason ? 'blocked_manual_review' : 'queued',
      nextWindowStartUtc: bounds?.windowStartUtc ?? null,
      nextWindowEndUtc: bounds?.windowEndUtc ?? null,
      approvedContentHash: ctx.guardInput.draft.contentHash,
      authorizedContactPointId: ctx.contactPointId,
      authorizedToEmail: preflight.normalizedToEmail ?? ctx.guardInput.draft.toEmail ?? '',
      authorizedCountryCode: compliance.normalizedCountry ?? 'UNKNOWN',
      authorizedCountryPolicyTier: compliance.tier,
      authorizedTimezone: tzResolution.ianaTimezone,
      authorizedLegalVerified: Boolean(business.entityLegalVerifiedByHuman),
      userConfirmedAt: nowIso,
      lastError: holdReason,
    });
  }

  async authorizeMode3SystemDraft(input: {
    draftId: string;
    nowIso?: string;
  }): Promise<ScheduledSendRecord> {
    if (this.settingRepo.getGlobalSendingPaused()) {
      throw new Error('All sending is paused globally.');
    }

    const nowIso = input.nowIso ?? nowIsoUtc();
    const ticket = this.requestSendConfirmation(input.draftId);
    return this.authorizeAndQueueScheduledSend({
      draftId: input.draftId,
      confirmToken: ticket.confirmToken,
      acknowledgeRecentContact: false,
      nowIso,
    });
  }

  /**
   * Executes one durable-authorized scheduled send during the recipient's local 09:30–11:30 window.
   * Immediately invalidates if bound material conditions changed; defers cleanly if cap/spacing hit.
   */
  async sendAuthorizedScheduledDraft(
    scheduledSendId: string,
    options?: { nowIso?: string },
  ): Promise<{ sent: boolean; invalidated?: boolean; deferred?: boolean; error?: string }> {
    if (this.settingRepo.getGlobalSendingPaused()) {
      return { sent: false, deferred: true, error: 'All sending is paused globally.' };
    }

    const scheduled = this.scheduledRepo.getById(scheduledSendId);
    if (!scheduled || scheduled.status !== 'queued') {
      return { sent: false, deferred: true };
    }

    const nowIso = options?.nowIso ?? nowIsoUtc();
    const gmailMeta = this.settingRepo.getGmailMeta();
    let accessToken = '';
    let scopes: string[] = [];

    if (gmailMeta.connected) {
      try {
        const auth = await this.resolveValidAccessToken();
        accessToken = auth.accessToken;
        scopes = auth.scopes;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.scheduledRepo.updateStatus(scheduled.id, 'queued', { lastError: msg });
        return { sent: false, deferred: true, error: msg };
      }
    }

    const ctx = this.buildGuardContext({
      draftId: scheduled.draftId,
      nowIso,
      acknowledgeRecentContact: true,
      gmailConnected: gmailMeta.connected && Boolean(accessToken),
      gmailScopes: scopes,
      scheduled,
    });

    const preview = evaluateSendPreconditions(ctx.guardInput);
    if (!preview.allowed) {
      const firstBlocker = preview.blockers[0] ?? 'Send preconditions failed.';
      const isTransientDeferral = preview.blockers.every(
        (b) =>
          b.includes('Daily outreach cap reached') ||
          b.includes('Minimum sending spacing active') ||
          b.includes('outside recipient 09:30–11:30 window') ||
          b.includes('Gmail is not connected'),
      );
      if (isTransientDeferral) {
        return { sent: false, deferred: true, error: firstBlocker };
      }

      this.scheduledRepo.updateStatus(scheduled.id, 'invalidated', {
        invalidatedReason: firstBlocker,
      });
      return { sent: false, invalidated: true, error: firstBlocker };
    }

    this.scheduledRepo.updateStatus(scheduled.id, 'sending');
    try {
      await this.runTransportSend({
        guardInput: ctx.guardInput,
        businessId: ctx.businessId,
        businessName: ctx.businessName,
        contactPointId: ctx.contactPointId,
        profile: ctx.profile,
        accessToken,
        actor: 'system',
      });
      return { sent: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { sent: false, error: msg };
    }
  }
}
