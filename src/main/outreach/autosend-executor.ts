import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import { canonicalizeJsonValue } from '../../core/discovery/types';
import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  computeDraftContentHash,
} from '../../core/outreach/approval';
import {
  computeAutoSendPolicyHash,
  computeProfileFooterHash,
  evaluateAutoSendAuthorizationGate,
  type AutoSendPolicySnapshot,
} from '../../core/outreach/autosend-policy';
import {
  evaluateFollowUpEligibility,
  renderPreApprovedFollowUpEmail,
} from '../../core/outreach/followup-engine';
import { matchSuppression } from '../../core/outreach/suppression';
import type { SqliteDatabase } from '../../db/client';
import { AuditRepository } from '../../db/repo/audit-repo';
import { AutoSendRepository } from '../../db/repo/autosend-repo';
import { BusinessRepository } from '../../db/repo/business-repo';
import { CampaignRepository } from '../../db/repo/campaign-repo';
import { ContactPointRepository } from '../../db/repo/contact-repo';
import { DraftRepository, renderHtmlFromPlainBody } from '../../db/repo/draft-repo';
import { FollowUpRepository } from '../../db/repo/followup-repo';
import { ScheduledSendRepository } from '../../db/repo/scheduled-send-repo';
import { ScoreRepository } from '../../db/repo/score-repo';
import { SettingRepository } from '../../db/repo/setting-repo';
import { SuppressionRepository } from '../../db/repo/suppression-repo';
import { ProfileSettingsSchema } from '../../shared/schemas';
import type { MainGmailSender } from '../gmail/send';

export class MainAutoSendExecutor {
  private readonly auditRepo: AuditRepository;
  private readonly autoSendRepo: AutoSendRepository;
  private readonly businessRepo: BusinessRepository;
  private readonly campaignRepo: CampaignRepository;
  private readonly contactRepo: ContactPointRepository;
  private readonly draftRepo: DraftRepository;
  private readonly followupRepo: FollowUpRepository;
  private readonly scheduledRepo: ScheduledSendRepository;
  private readonly scoreRepo: ScoreRepository;
  private readonly settingRepo: SettingRepository;
  private readonly suppressionRepo: SuppressionRepository;

  constructor(
    private readonly db: SqliteDatabase,
    private readonly gmailSender: MainGmailSender,
    private readonly logger?: Logger,
    private readonly notify?: (title: string, body: string) => void,
  ) {
    this.auditRepo = new AuditRepository(db);
    this.autoSendRepo = new AutoSendRepository(db);
    this.businessRepo = new BusinessRepository(db);
    this.campaignRepo = new CampaignRepository(db);
    this.contactRepo = new ContactPointRepository(db);
    this.draftRepo = new DraftRepository(db);
    this.followupRepo = new FollowUpRepository(db);
    this.scheduledRepo = new ScheduledSendRepository(db);
    this.scoreRepo = new ScoreRepository(db);
    this.settingRepo = new SettingRepository(db);
    this.suppressionRepo = new SuppressionRepository(db);
  }

  buildCurrentPolicySnapshot(campaignId: string): {
    snapshot: AutoSendPolicySnapshot;
    hash: string;
  } {
    const campaign = this.campaignRepo.getById(campaignId);
    if (!campaign) {
      throw new Error(`Campaign "${campaignId}" not found`);
    }
    const limits = this.settingRepo.getOutreachLimitsConfig();
    const profile = this.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
    const campaignConfigHash = createHash('sha256')
      .update(JSON.stringify(canonicalizeJsonValue(campaign.config)))
      .digest('hex');

    const snapshot: AutoSendPolicySnapshot = {
      campaignId,
      minScore: campaign.config.minScore,
      websiteFilters: [campaign.config.websiteFilter],
      requireVerifiedEmail: true,
      allowedCountries: limits.allowedCountries,
      dailyCap: Math.min(20, limits.dailySendCap),
      minSpacingSeconds: Math.max(120, limits.minSendIntervalSeconds),
      profileFooterHash: computeProfileFooterHash({
        yourName: profile.yourName,
        businessName: profile.businessName,
        physicalAddress: profile.physicalAddress,
      }),
      campaignConfigHash,
    };

    return {
      snapshot,
      hash: computeAutoSendPolicyHash(snapshot),
    };
  }

  async tick(nowIso: string = nowIsoUtc()): Promise<{
    processedCampaigns: number;
    queuedOrSent: number;
    held: number;
    suspended: number;
    followUpsProcessed: number;
  }> {
    let processedCampaigns = 0;
    let queuedOrSent = 0;
    let held = 0;
    let suspended = 0;
    let followUpsProcessed = 0;

    const globalPaused = this.settingRepo.getGlobalSendingPaused();
    if (globalPaused) {
      return { processedCampaigns, queuedOrSent, held, suspended, followUpsProcessed };
    }

    const enabledAuths = this.autoSendRepo.listEnabled();
    for (const auth of enabledAuths) {
      processedCampaigns += 1;
      try {
        const { hash } = this.buildCurrentPolicySnapshot(auth.campaignId);
        const gate = evaluateAutoSendAuthorizationGate(auth, hash, globalPaused);
        if (!gate.allowed) {
          if (gate.shouldAutoSuspend) {
            this.autoSendRepo.suspendAuthorization(auth.campaignId, gate.reason);
            this.auditRepo.record({
              actor: 'system',
              action: 'autosend.auto_suspended',
              entity: 'auto_send_authorization',
              entityId: auth.id,
              after: { campaignId: auth.campaignId, reason: gate.reason },
            });
            this.notify?.('Mode 3 Auto-Send Paused', gate.reason);
            suspended += 1;
          }
          continue;
        }

        // Find APPROVED email drafts linked to businesses in this campaign not yet sent/queued
        const candidateDrafts = this.db
          .prepare<[string], { draft_id: string; business_id: string }>(
            `SELECT d.id AS draft_id, d.business_id
             FROM draft d
             JOIN campaign_business cb ON cb.business_id = d.business_id
             WHERE cb.campaign_id = ?
               AND d.channel = 'email'
               AND d.status = 'APPROVED'
               AND NOT EXISTS (
                 SELECT 1 FROM scheduled_send s
                 WHERE s.draft_id = d.id AND s.status IN ('queued', 'sending', 'sent')
               )
             ORDER BY d.approved_at ASC
             LIMIT 10`,
          )
          .all(auth.campaignId);

        for (const row of candidateDrafts) {
          if (this.settingRepo.getGlobalSendingPaused()) {
            break;
          }

          const score = this.scoreRepo.getCurrentScore(row.business_id, auth.campaignId);
          const numericScore = score?.displayedTotal ?? score?.total ?? 0;
          if (numericScore < auth.policySnapshot.minScore) {
            this.autoSendRepo.appendLog({
              authorizationId: auth.id,
              campaignId: auth.campaignId,
              businessId: row.business_id,
              draftId: row.draft_id,
              decision: 'skipped',
              reason: `Lead score ${numericScore} is below frozen Mode 3 threshold ${auth.policySnapshot.minScore}.`,
            });
            continue;
          }

          try {
            const sched = await this.gmailSender.authorizeMode3SystemDraft({
              draftId: row.draft_id,
              nowIso,
            });
            if (sched.status === 'blocked_manual_review') {
              this.autoSendRepo.appendLog({
                authorizationId: auth.id,
                campaignId: auth.campaignId,
                businessId: row.business_id,
                draftId: row.draft_id,
                decision: 'held_manual',
                reason: sched.lastError ?? 'Held for manual country/legal/timezone review.',
              });
              held += 1;
              continue;
            }

            const sendOutcome = await this.gmailSender.sendAuthorizedScheduledDraft(sched.id, {
              nowIso,
            });
            this.autoSendRepo.appendLog({
              authorizationId: auth.id,
              campaignId: auth.campaignId,
              businessId: row.business_id,
              draftId: row.draft_id,
              decision: sendOutcome.sent ? 'sent' : 'queued_window',
              reason: sendOutcome.sent
                ? 'Sent via Mode 3 within recipient window and cap.'
                : sendOutcome.error ?? 'Queued for next local 09:30–11:30 recipient window.',
            });
            queuedOrSent += 1;

            // Enroll into pre-approved follow-up sequence if one is active for campaign
            if (sendOutcome.sent) {
              const seq = this.followupRepo.getSequenceForCampaign(auth.campaignId);
              if (seq && seq.active && seq.steps.length > 0) {
                const nextMs = Date.parse(nowIso) + seq.steps[0]!.delayDays * 86_400_000;
                this.followupRepo.enrollBusiness({
                  sequenceId: seq.id,
                  businessId: row.business_id,
                  campaignId: auth.campaignId,
                  lastSentDraftId: row.draft_id,
                  nextSendAt: new Date(nextMs).toISOString(),
                });
              }
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.autoSendRepo.appendLog({
              authorizationId: auth.id,
              campaignId: auth.campaignId,
              businessId: row.business_id,
              draftId: row.draft_id,
              decision: 'held_manual',
              reason: msg,
            });
            held += 1;
          }
        }

        // Process due follow-up enrollments for this campaign
        const dueEnrollments = this.followupRepo
          .listEnrollmentsForCampaign(auth.campaignId)
          .filter(
            (e) =>
              e.status === 'active' &&
              e.nextSendAt !== null &&
              Date.parse(e.nextSendAt) <= Date.parse(nowIso),
          );

        const seq = this.followupRepo.getSequenceForCampaign(auth.campaignId);
        if (!seq) continue;

        for (const enrollment of dueEnrollments) {
          followUpsProcessed += 1;
          const biz = this.businessRepo.getById(enrollment.businessId);
          if (!biz) continue;

          const hasReplied = Boolean(
            this.db
              .prepare<[string], { id: string }>(
                'SELECT id FROM reply WHERE business_id = ? LIMIT 1',
              )
              .get(biz.id),
          );
          const contacts = this.contactRepo.listByBusiness(biz.id);
          const emailContact = contacts.find((c) => c.type === 'email' && !c.suppressed) ?? null;
          const suppressions = this.suppressionRepo.listAll();
          const emailSuppressed =
            !emailContact ||
            matchSuppression(
              {
                email: emailContact.valueNorm,
                domain: biz.registrableDomain,
                phone: biz.primaryPhoneE164,
                businessDoNotContact: biz.doNotContact,
              },
              suppressions,
            ).suppressed;

          const lastMsg = enrollment.lastSentDraftId
            ? this.db
                .prepare<[string], { created_at: string }>(
                  'SELECT created_at FROM message WHERE draft_id = ? ORDER BY created_at DESC LIMIT 1',
                )
                .get(enrollment.lastSentDraftId)
            : null;

          const elig = evaluateFollowUpEligibility({
            globalPauseAllSending: this.settingRepo.getGlobalSendingPaused(),
            sequenceActive: seq.active,
            sequenceApprovedByHuman: Boolean(seq.approvedByHumanAt),
            hasReplied,
            emailSuppressed,
            businessDoNotContact: biz.doNotContact,
            currentStep: enrollment.currentStep,
            steps: seq.steps,
            lastSentAtIso: lastMsg?.created_at ?? enrollment.createdAt,
            nowIso,
          });

          if (elig.nextStatus) {
            this.followupRepo.advanceOrFinishEnrollment({
              enrollmentId: enrollment.id,
              status: elig.nextStatus,
              stoppedReason: elig.reason,
            });
            this.autoSendRepo.appendLog({
              authorizationId: auth.id,
              campaignId: auth.campaignId,
              businessId: biz.id,
              sequenceStep: enrollment.currentStep + 1,
              decision: 'skipped',
              reason: elig.reason,
            });
            continue;
          }

          if (!elig.eligible || !elig.dueStep || !emailContact) {
            continue;
          }

          const profile = this.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
          const rendered = renderPreApprovedFollowUpEmail({
            step: elig.dueStep,
            businessName: biz.displayName,
            recipientPersonName: emailContact.personName ?? null,
            profile,
          });
          const bodyHtml = renderHtmlFromPlainBody(rendered.bodyText);
          const contentHash = computeDraftContentHash(
            rendered.subject,
            rendered.bodyText,
            bodyHtml,
            emailContact.value,
          );

          const draftId = newUlid();
          this.db
            .prepare(
              `INSERT INTO draft (
                id, business_id, opportunity_id, contact_point_id, channel, tone, language,
                subject, body, body_html, ai_conclusion_id, status, approved_at, content_hash,
                last_error, created_at, updated_at
              ) VALUES (?, ?, NULL, ?, 'email', ?, ?, ?, ?, ?, NULL, 'APPROVED', ?, ?, NULL, ?, ?)`,
            )
            .run(
              draftId,
              biz.id,
              emailContact.id,
              profile.writingTone,
              profile.defaultLanguage,
              rendered.subject,
              rendered.bodyText,
              bodyHtml,
              nowIso,
              contentHash,
              nowIso,
              nowIso,
            );

          try {
            const sched = await this.gmailSender.authorizeMode3SystemDraft({
              draftId,
              nowIso,
            });
            const outcome = await this.gmailSender.sendAuthorizedScheduledDraft(sched.id, { nowIso });
            const nextStepNum = enrollment.currentStep + 1;
            const nextStepDef = seq.steps.find((s) => s.stepNumber === nextStepNum);
            this.followupRepo.advanceOrFinishEnrollment({
              enrollmentId: enrollment.id,
              status: nextStepDef ? 'active' : 'completed',
              currentStep: nextStepNum,
              nextSendAt: nextStepDef
                ? new Date(Date.parse(nowIso) + nextStepDef.delayDays * 86_400_000).toISOString()
                : null,
              lastSentDraftId: draftId,
              stoppedReason: nextStepDef ? null : 'All follow-up steps dispatched.',
            });
            this.autoSendRepo.appendLog({
              authorizationId: auth.id,
              campaignId: auth.campaignId,
              businessId: biz.id,
              draftId,
              sequenceStep: elig.dueStep.stepNumber + 1,
              decision: outcome.sent ? 'sent' : 'queued_window',
              reason: outcome.sent
                ? `Pre-approved follow-up step ${elig.dueStep.stepNumber} sent.`
                : `Pre-approved follow-up step ${elig.dueStep.stepNumber} queued for window.`,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.autoSendRepo.appendLog({
              authorizationId: auth.id,
              campaignId: auth.campaignId,
              businessId: biz.id,
              draftId,
              sequenceStep: elig.dueStep.stepNumber + 1,
              decision: 'held_manual',
              reason: msg,
            });
          }
        }
      } catch (err) {
        this.logger?.error({ err, campaignId: auth.campaignId }, 'AutoSendExecutor campaign error');
      }
    }

    return { processedCampaigns, queuedOrSent, held, suspended, followUpsProcessed };
  }
}
