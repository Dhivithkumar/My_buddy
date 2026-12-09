import { isContactSendable } from '../contacts/verify-rules';
import { computeDraftContentHash } from './approval';
import { validateDraftClaims } from './claim-validator';
import {
  evaluateFullOutreachCountryCompliance,
  normalizeAllowedCountries,
} from './country-policy';
import { lintOutreachDraft } from './lint';
import { isInstantInsideRecipientSendWindow } from './send-window';
import {
  extractDomainFromEmail,
  matchSuppression,
  normalizeEmailForSuppression,
} from './suppression';
import type { SendGuardEvaluationInput, SendGuardEvaluationResult } from './types';

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

/**
 * Evaluates every Blueprint sending precondition at send time.
 * Supports both interactive 5-minute confirmation tickets AND durable scheduled-send authorizations.
 * Must pass 100% of gates before calling Gmail API or acquiring send lock.
 */
export function evaluateSendPreconditions(
  input: SendGuardEvaluationInput,
): SendGuardEvaluationResult {
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (input.draft.status !== 'APPROVED') {
    blockers.push(`Draft must be explicitly approved first (current status: "${input.draft.status}").`);
  }

  const normalizedToEmail = normalizeEmailForSuppression(input.draft.toEmail);
  const normalizedDomain = extractDomainFromEmail(normalizedToEmail) ?? input.websiteDomain;
  const currentHash = computeDraftContentHash(
    input.draft.subject,
    input.draft.bodyText,
    input.draft.bodyHtml,
    input.draft.toEmail,
  );

  if (input.scheduledAuthorization) {
    const auth = input.scheduledAuthorization;
    if (!auth.userConfirmedAt) {
      blockers.push('Durable scheduled-send authorization timestamp is missing.');
    }
    if (
      currentHash !== input.draft.contentHash ||
      auth.approvedContentHash !== currentHash
    ) {
      blockers.push('Scheduled authorization invalidated: draft content changed after confirmation.');
    }
    if ((auth.authorizedContactPointId ?? null) !== (input.contactPointId ?? null)) {
      blockers.push('Scheduled authorization invalidated: selected contact changed.');
    }
    if (!normalizedToEmail || auth.authorizedToEmail.trim().toLowerCase() !== normalizedToEmail) {
      blockers.push('Scheduled authorization invalidated: recipient email address changed.');
    }
    const normalizedBizCountry = input.businessCountryCode
      ? input.businessCountryCode.trim().toUpperCase()
      : '';
    if (!normalizedBizCountry || auth.authorizedCountryCode !== normalizedBizCountry) {
      blockers.push('Scheduled authorization invalidated: business country changed.');
    }
    if (auth.timezoneConfidence !== 'high' || !auth.recipientTimezone) {
      blockers.push('Recipient timezone is unknown; scheduled message must stay in manual review.');
    } else if (auth.authorizedTimezone !== auth.recipientTimezone) {
      blockers.push('Scheduled authorization invalidated: recipient timezone changed.');
    } else if (!isInstantInsideRecipientSendWindow(auth.recipientTimezone, input.nowIso)) {
      blockers.push(
        `Current instant is outside recipient 09:30–11:30 window (${auth.recipientTimezone}).`,
      );
    }
  } else {
    if (
      !input.confirmTicket ||
      !input.expectedConfirmToken ||
      input.submittedConfirmToken !== input.expectedConfirmToken
    ) {
      blockers.push('Valid explicit send confirmation token is required.');
    } else {
      const expiresMs = Date.parse(input.confirmTicket.expiresAt);
      const nowMs = Date.parse(input.nowIso);
      if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs) || nowMs > expiresMs) {
        blockers.push('Send confirmation dialog expired; reopen confirmation before sending.');
      }
      if (input.confirmTicket.draftId !== input.draft.id) {
        blockers.push('Confirmation token does not match this draft.');
      }
      if (
        currentHash !== input.draft.contentHash ||
        input.confirmTicket.contentHash !== currentHash
      ) {
        blockers.push('Draft content changed after approval; review and approve again before sending.');
      }
    }
  }

  if (!input.gmailConnected) {
    blockers.push('Gmail is not connected. Connect Gmail in Profile & Integrations Settings.');
  } else if (!input.gmailScopes.includes(GMAIL_SEND_SCOPE)) {
    blockers.push('Connected Gmail token lacks required gmail.send permission.');
  }

  const normalizedAllowlist = normalizeAllowedCountries(input.limits.allowedCountries);
  if (normalizedAllowlist.length === 0) {
    blockers.push('Outreach country allowlist is empty in Settings.');
  } else {
    const compliance = evaluateFullOutreachCountryCompliance({
      countryCode: input.businessCountryCode,
      policy: input.countryCompliancePolicy,
      allowedCountries: normalizedAllowlist,
      entityLegalKind: input.entityLegalKind,
      entityLegalVerifiedByHuman: input.entityLegalVerifiedByHuman,
      websiteClassification: input.websiteClassification,
      contactType: input.contactType,
      contactEmail: input.draft.toEmail,
      contactSourceOrigin: input.contactSourceOrigin,
      contactVerificationLevel: input.contactVerificationLevel,
      contactHasPublishedEvidence: input.contactHasPublishedEvidence,
      hasActiveServiceOpportunity: input.hasActiveServiceOpportunity,
      hasManualCountryException: input.hasManualCountryException,
    });
    if (!compliance.allowedToSend && compliance.reason) {
      blockers.push(compliance.reason);
    }
  }

  if (!normalizedToEmail) {
    blockers.push('Draft has no valid recipient email address.');
  } else if (
    !input.contactVerificationLevel ||
    !isContactSendable(input.contactVerificationLevel, input.contactHasPublishedEvidence)
  ) {
    blockers.push(
      `Recipient contact "${normalizedToEmail}" is not verified at a sendable level (${input.contactVerificationLevel ?? 'unverified'}).`,
    );
  }

  const suppressionMatch = matchSuppression(
    {
      email: normalizedToEmail,
      domain: input.websiteDomain ?? normalizedDomain,
      phone: input.businessPhone,
      businessDoNotContact: input.businessDoNotContact,
    },
    input.suppressions,
  );
  if (suppressionMatch.suppressed && suppressionMatch.message) {
    blockers.push(suppressionMatch.message);
  }

  const lintResult = lintOutreachDraft({
    subject: input.draft.subject,
    bodyText: input.draft.bodyText,
    recipientEmail: normalizedToEmail,
    profile: input.profile,
  });
  for (const err of lintResult.errors) {
    blockers.push(err.message);
  }
  for (const warn of lintResult.warnings) {
    warnings.push(warn.message);
  }

  const claimOutcome = validateDraftClaims({
    claims: input.claims,
    facts: input.facts,
    bodyText: input.draft.bodyText,
    nowIso: input.nowIso,
  });
  for (const blocker of claimOutcome.blockers) {
    blockers.push(blocker);
  }
  if (!claimOutcome.allClaimsHumanApproved) {
    blockers.push('All cited claims must be confirmed by a human before sending.');
  }
  for (const warn of claimOutcome.warnings) {
    warnings.push(warn);
  }

  if (input.limits.sendsToday >= input.limits.dailySendCap) {
    blockers.push(
      `Daily outreach cap reached (${input.limits.sendsToday}/${input.limits.dailySendCap} sent in last 24h).`,
    );
  }

  const nowMs = Date.parse(input.nowIso);
  if (input.limits.lastSentAt && Number.isFinite(nowMs)) {
    const lastSentMs = Date.parse(input.limits.lastSentAt);
    if (Number.isFinite(lastSentMs)) {
      const elapsedSec = (nowMs - lastSentMs) / 1000;
      if (elapsedSec < input.limits.minSendIntervalSeconds) {
        const waitSec = Math.ceil(input.limits.minSendIntervalSeconds - elapsedSec);
        blockers.push(
          `Minimum sending spacing active; wait ${waitSec}s before sending the next email.`,
        );
      }
    }
  }

  if (input.lastBusinessContactedAtIso && Number.isFinite(nowMs)) {
    const lastContactMs = Date.parse(input.lastBusinessContactedAtIso);
    if (Number.isFinite(lastContactMs) && nowMs - lastContactMs < NINETY_DAYS_MS) {
      if (!input.acknowledgeRecentContact) {
        blockers.push(
          'This business or domain was contacted within the last 90 days; acknowledge the warning to proceed.',
        );
      } else {
        warnings.push('Business or domain was contacted within the last 90 days (warning acknowledged).');
      }
    }
  }

  return {
    allowed: blockers.length === 0,
    blockers,
    warnings,
    normalizedToEmail,
    normalizedDomain,
  };
}
