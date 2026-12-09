import { isFactOlderThan30Days } from '../evidence/fact-rules';
import { findUnboundFactualSentences } from './claim-extractor';
import type {
  ClaimValidationCandidate,
  ClaimValidationOutcome,
  EligibleFactLookupItem,
} from './types';

function parseEvidenceIds(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export interface ValidateClaimsInput {
  claims: readonly ClaimValidationCandidate[];
  facts: readonly EligibleFactLookupItem[];
  bodyText: string;
  nowIso: string;
  requireHumanApprovalForObserved?: boolean;
}

/**
 * Validates every outreach claim against stored facts + evidence + staleness + human review.
 * AI conclusions, stale (>30d) observed facts, conflicting facts, rejected/superseded facts,
 * and zero-evidence records are strictly blocked from supporting outreach claims.
 */
export function validateDraftClaims(input: ValidateClaimsInput): ClaimValidationOutcome {
  const requireHumanApproval = input.requireHumanApprovalForObserved ?? true;
  const factMap = new Map(input.facts.map((fact) => [fact.id, fact]));

  const blockers: string[] = [];
  const warnings: string[] = [];
  const claimStatuses: ClaimValidationOutcome['claimStatuses'] = [];

  let allApproved = true;
  let requiresHumanReview = false;

  for (const claim of input.claims) {
    if (claim.rejected) {
      allApproved = false;
      blockers.push(`Claim "${claim.claimText.slice(0, 60)}" was rejected and must be removed.`);
      claimStatuses.push({
        claimId: claim.id,
        factId: claim.factId,
        factStatus: null,
        reviewBadge: '[Blocked]',
        valid: false,
        humanApproved: false,
        reason: 'Claim was marked rejected.',
      });
      continue;
    }

    const fact = factMap.get(claim.factId);
    if (!fact) {
      allApproved = false;
      blockers.push(`Claim references missing fact ID "${claim.factId}".`);
      claimStatuses.push({
        claimId: claim.id,
        factId: claim.factId,
        factStatus: null,
        reviewBadge: '[Blocked]',
        valid: false,
        humanApproved: false,
        reason: 'Referenced fact record does not exist for this business.',
      });
      continue;
    }

    if (fact.status === 'superseded' || fact.status === 'rejected') {
      allApproved = false;
      blockers.push(`Fact "${fact.key}" (${fact.id}) is ${fact.status} and cannot support claims.`);
      claimStatuses.push({
        claimId: claim.id,
        factId: fact.id,
        factStatus: fact.status,
        reviewBadge: '[Blocked]',
        valid: false,
        humanApproved: false,
        reason: `Fact status is ${fact.status}.`,
      });
      continue;
    }

    if (fact.hasConflict) {
      allApproved = false;
      blockers.push(`Fact "${fact.key}" has an unresolved source conflict.`);
      claimStatuses.push({
        claimId: claim.id,
        factId: fact.id,
        factStatus: fact.status,
        reviewBadge: '[Blocked]',
        valid: false,
        humanApproved: false,
        reason: 'Fact has an active source conflict.',
      });
      continue;
    }

    const evidenceIds = parseEvidenceIds(fact.evidenceIdsJson);
    if (evidenceIds.length === 0) {
      allApproved = false;
      blockers.push(`Fact "${fact.key}" lacks stored evidence references.`);
      claimStatuses.push({
        claimId: claim.id,
        factId: fact.id,
        factStatus: fact.status,
        reviewBadge: '[Blocked]',
        valid: false,
        humanApproved: false,
        reason: 'Fact has zero supporting evidence IDs.',
      });
      continue;
    }

    if (fact.status === 'observed' && isFactOlderThan30Days(fact.createdAt, input.nowIso)) {
      allApproved = false;
      blockers.push(`Observed fact "${fact.key}" is older than 30 days and requires re-verification.`);
      claimStatuses.push({
        claimId: claim.id,
        factId: fact.id,
        factStatus: fact.status,
        reviewBadge: '[Blocked]',
        valid: false,
        humanApproved: false,
        reason: 'Observed fact is stale (> 30 days old).',
      });
      continue;
    }

    const isVerified = fact.status === 'verified';
    const reviewBadge = isVerified ? '[Human Verified]' : '[Observed — Review Needed]';

    if (!isVerified) {
      requiresHumanReview = true;
    }

    if (!claim.humanApproved) {
      allApproved = false;
      if (!isVerified || requireHumanApproval) {
        warnings.push(
          `Claim on "${fact.key}" (${reviewBadge}) needs explicit human confirmation before approval.`,
        );
      }
    }

    claimStatuses.push({
      claimId: claim.id,
      factId: fact.id,
      factStatus: fact.status,
      reviewBadge,
      valid: true,
      humanApproved: claim.humanApproved,
      reason: null,
    });
  }

  const unbound = findUnboundFactualSentences(
    input.bodyText,
    input.claims.filter((c) => !c.rejected).map((c) => c.claimText),
    input.facts,
  );

  for (const item of unbound) {
    warnings.push(`Unbound factual sentence detected: "${item.sentence}" — ${item.reason}`);
  }

  return {
    valid: blockers.length === 0,
    allClaimsHumanApproved: allApproved,
    requiresHumanReview,
    blockers,
    warnings,
    claimStatuses,
  };
}
