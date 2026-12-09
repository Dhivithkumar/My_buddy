import { computeDeterministicFingerprint } from '../opportunity/validation';
import type { DraftLintResult, SharedDraftStatus } from '../../shared/types';
import type { ClaimValidationOutcome } from './types';

export function computeDraftContentHash(
  subject: string,
  bodyText: string,
  bodyHtml: string,
  toEmail: string | null,
): string {
  return computeDeterministicFingerprint({
    subject: subject.trim(),
    bodyText: bodyText.replace(/\r\n/g, '\n').trim(),
    bodyHtml: bodyHtml.trim(),
    toEmail: toEmail ? toEmail.trim().toLowerCase() : null,
  });
}

const ALLOWED_TRANSITIONS: Record<SharedDraftStatus, readonly SharedDraftStatus[]> = {
  GENERATING: ['DRAFT', 'AWAITING_APPROVAL', 'FAILED', 'REJECTED'],
  DRAFT: ['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'REJECTED'],
  AWAITING_APPROVAL: ['AWAITING_APPROVAL', 'DRAFT', 'APPROVED', 'REJECTED'],
  APPROVED: ['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'SENDING', 'REJECTED'],
  SENDING: ['SENT', 'FAILED', 'APPROVED'],
  FAILED: ['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'REJECTED'],
  SENT: [],
  REJECTED: [],
};

export function canTransitionDraftStatus(
  from: SharedDraftStatus,
  to: SharedDraftStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertDraftEditable(status: SharedDraftStatus): void {
  if (status === 'SENT' || status === 'SENDING' || status === 'REJECTED') {
    throw new Error(`Draft with status "${status}" is immutable and cannot be edited.`);
  }
}

/**
 * Whenever approved or draft copy changes, any existing approval must be cleared so
 * a human explicitly reviews and approves the modified text before sending.
 */
export function resolveStatusAfterContentEdit(
  currentStatus: SharedDraftStatus,
  hasPendingClaimReviews: boolean,
): { nextStatus: SharedDraftStatus; clearedApproval: boolean } {
  assertDraftEditable(currentStatus);
  return {
    nextStatus: hasPendingClaimReviews ? 'AWAITING_APPROVAL' : 'DRAFT',
    clearedApproval: currentStatus === 'APPROVED',
  };
}

export interface EvaluateApprovalEligibilityInput {
  currentStatus: SharedDraftStatus;
  lint: DraftLintResult;
  claimValidation: ClaimValidationOutcome;
}

export interface EvaluateApprovalEligibilityResult {
  canApprove: boolean;
  reasons: string[];
}

export function evaluateApprovalEligibility(
  input: EvaluateApprovalEligibilityInput,
): EvaluateApprovalEligibilityResult {
  const reasons: string[] = [];

  if (!canTransitionDraftStatus(input.currentStatus, 'APPROVED')) {
    reasons.push(`Cannot approve draft from status "${input.currentStatus}".`);
  }

  for (const err of input.lint.errors) {
    reasons.push(err.message);
  }

  for (const blocker of input.claimValidation.blockers) {
    reasons.push(blocker);
  }

  if (!input.claimValidation.allClaimsHumanApproved) {
    reasons.push(
      'Every factual claim (including Observed facts) must be explicitly confirmed by a human before approving.',
    );
  }

  return {
    canApprove: reasons.length === 0,
    reasons,
  };
}
