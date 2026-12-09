import { createHash } from 'node:crypto';
import { canonicalizeJsonValue } from '../discovery/types';

export interface AutoSendPolicySnapshot {
  campaignId: string;
  minScore: number;
  websiteFilters: string[];
  requireVerifiedEmail: boolean;
  allowedCountries: string[];
  dailyCap: number;
  minSpacingSeconds: number;
  profileFooterHash: string;
  campaignConfigHash: string;
}

export interface AutoSendAuthorizationState {
  enabled: boolean;
  suspendedReason: string | null;
  policySnapshotHash: string;
  testBatchRequiredCount: number;
  testBatchReviewedCount: number;
  testBatchApproved: boolean;
  authorizedByHumanAt: string | null;
}

export interface AutoSendGateDecision {
  allowed: boolean;
  shouldAutoSuspend: boolean;
  reason: string;
}

export function computeProfileFooterHash(input: {
  yourName: string;
  businessName: string;
  physicalAddress: string;
}): string {
  const payload = canonicalizeJsonValue({
    yourName: input.yourName.trim(),
    businessName: input.businessName.trim(),
    physicalAddress: input.physicalAddress.trim(),
  });
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function computeAutoSendPolicyHash(snapshot: AutoSendPolicySnapshot): string {
  const normalized = canonicalizeJsonValue({
    campaignId: snapshot.campaignId,
    minScore: snapshot.minScore,
    websiteFilters: [...snapshot.websiteFilters].sort(),
    requireVerifiedEmail: Boolean(snapshot.requireVerifiedEmail),
    allowedCountries: [...snapshot.allowedCountries].map((c) => c.trim().toUpperCase()).sort(),
    dailyCap: Math.min(20, Math.max(1, Math.floor(snapshot.dailyCap))),
    minSpacingSeconds: Math.max(120, Math.floor(snapshot.minSpacingSeconds)),
    profileFooterHash: snapshot.profileFooterHash,
    campaignConfigHash: snapshot.campaignConfigHash,
  });
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

/**
 * Evaluates whether a Mode 3 Auto-Send authorization may execute right now.
 * Enforces:
 * - Global emergency Pause All Sending kill switch
 * - Policy snapshot hash equality (auto-suspends if rules, profile footer, or limits edited)
 * - Mandatory human-reviewed test batch approval gate
 */
export function evaluateAutoSendAuthorizationGate(
  auth: AutoSendAuthorizationState,
  currentPolicyHash: string,
  globalPauseAllSending: boolean,
): AutoSendGateDecision {
  if (globalPauseAllSending) {
    return {
      allowed: false,
      shouldAutoSuspend: false,
      reason: 'Global "Pause All Sending" switch is enabled.',
    };
  }

  if (!auth.enabled) {
    return {
      allowed: false,
      shouldAutoSuspend: false,
      reason: auth.suspendedReason ?? 'Mode 3 Auto-Send is disabled for this campaign.',
    };
  }

  if (!auth.authorizedByHumanAt) {
    return {
      allowed: false,
      shouldAutoSuspend: true,
      reason: 'Missing explicit human authorization timestamp; auto-suspending Mode 3.',
    };
  }

  if (!auth.testBatchApproved || auth.testBatchReviewedCount < auth.testBatchRequiredCount) {
    return {
      allowed: false,
      shouldAutoSuspend: true,
      reason: `Mandatory test batch review incomplete (${auth.testBatchReviewedCount}/${auth.testBatchRequiredCount} approved); auto-suspending Mode 3.`,
    };
  }

  if (auth.policySnapshotHash !== currentPolicyHash) {
    return {
      allowed: false,
      shouldAutoSuspend: true,
      reason:
        'Campaign rules, outreach limits, or sender profile changed after authorization; Mode 3 auto-suspended until re-confirmed.',
    };
  }

  return {
    allowed: true,
    shouldAutoSuspend: false,
    reason: 'Mode 3 policy lock and test-batch gate verified.',
  };
}
