import { describe, expect, it } from 'vitest';
import {
  assertDraftEditable,
  evaluateApprovalEligibility,
  lintOutreachDraft,
  resolveStatusAfterContentEdit,
  validateDraftClaims,
  type EligibleFactLookupItem,
} from '../../../src/core/outreach';

const VALID_PROFILE = {
  yourName: 'Dhivith Kumar',
  businessName: 'Bright Local Studio',
  physicalAddress: '42 MG Road, Bengaluru 560001',
  email: 'hello@brightlocal.in',
};

function makeFact(overrides: Partial<EligibleFactLookupItem>): EligibleFactLookupItem {
  return {
    id: overrides.id ?? 'fact_1',
    key: overrides.key ?? 'website_classification',
    valueJson: overrides.valueJson ?? '"WEBSITE_POSSIBLY_OUTDATED"',
    status: overrides.status ?? 'observed',
    evidenceIdsJson: overrides.evidenceIdsJson ?? '["ev_1"]',
    sourceRank: overrides.sourceRank ?? 2,
    hasConflict: overrides.hasConflict ?? false,
    createdAt: overrides.createdAt ?? '2026-11-22T00:00:00.000Z',
  };
}

describe('Phase 5 Claim Validation, Lint Rules & Approval State Machine', () => {
  const nowIso = '2026-11-26T00:00:00.000Z';

  it('distinguishes Human Verified vs Observed facts and blocks stale/conflicting/superseded facts', () => {
    const outcome = validateDraftClaims({
      claims: [
        { id: 'c1', claimText: 'Verified note', factId: 'f_ver', humanApproved: true },
        { id: 'c2', claimText: 'Observed note', factId: 'f_obs', humanApproved: false },
        { id: 'c3', claimText: 'Stale note', factId: 'f_stale', humanApproved: true },
        { id: 'c4', claimText: 'Missing note', factId: 'f_missing', humanApproved: true },
      ],
      facts: [
        makeFact({ id: 'f_ver', status: 'verified' }),
        makeFact({ id: 'f_obs', status: 'observed' }),
        makeFact({ id: 'f_stale', status: 'observed', createdAt: '2026-09-01T00:00:00.000Z' }),
      ],
      bodyText: 'Verified note. Observed note.',
      nowIso,
    });

    expect(outcome.valid).toBe(false);
    expect(outcome.allClaimsHumanApproved).toBe(false);
    expect(outcome.requiresHumanReview).toBe(true);
    expect(outcome.claimStatuses[0]!.reviewBadge).toBe('[Human Verified]');
    expect(outcome.claimStatuses[1]!.reviewBadge).toBe('[Observed — Review Needed]');
    expect(outcome.claimStatuses[2]!.reviewBadge).toBe('[Blocked]');
    expect(outcome.claimStatuses[3]!.reviewBadge).toBe('[Blocked]');
  });

  it('flags missing address, missing STOP opt-out, placeholders, and spam phrases in draft lint', () => {
    const badLint = lintOutreachDraft({
      subject: 'FREE URGENT 100% guarantee for you!!',
      bodyText: 'Hi {{name}}, GUARANTEED #1 rankings ACT NOW!!',
      recipientEmail: 'noreply@clinic.in',
      profile: VALID_PROFILE,
    });

    expect(badLint.passed).toBe(false);
    const errorCodes = new Set(badLint.errors.map((e) => e.code));
    expect(errorCodes.has('missing_body_address')).toBe(true);
    expect(errorCodes.has('missing_opt_out')).toBe(true);
    expect(errorCodes.has('noreply_recipient')).toBe(true);
    expect(errorCodes.has('unresolved_placeholder')).toBe(true);
    expect(errorCodes.has('spam_phrase')).toBe(true);
  });

  it('blocks approval until lint passes and every claim is human approved, clears approval on edit, and locks SENT', () => {
    const cleanBody = `Hi Clinic team,\n\nWe observed your website copyright is from 2019.\n\n${VALID_PROFILE.physicalAddress}\nReply STOP to opt out.`;
    const lint = lintOutreachDraft({
      subject: 'Website footer check',
      bodyText: cleanBody,
      recipientEmail: 'care@clinic.in',
      profile: VALID_PROFILE,
    });
    expect(lint.passed).toBe(true);

    const unapprovedClaims = validateDraftClaims({
      claims: [{ id: 'c1', claimText: 'your website copyright is from 2019', factId: 'f1', humanApproved: false }],
      facts: [makeFact({ id: 'f1', status: 'observed' })],
      bodyText: cleanBody,
      nowIso,
    });

    const blocked = evaluateApprovalEligibility({
      currentStatus: 'AWAITING_APPROVAL',
      lint,
      claimValidation: unapprovedClaims,
    });
    expect(blocked.canApprove).toBe(false);

    const approvedClaims = validateDraftClaims({
      claims: [{ id: 'c1', claimText: 'your website copyright is from 2019', factId: 'f1', humanApproved: true }],
      facts: [makeFact({ id: 'f1', status: 'observed' })],
      bodyText: cleanBody,
      nowIso,
    });
    const allowed = evaluateApprovalEligibility({
      currentStatus: 'AWAITING_APPROVAL',
      lint,
      claimValidation: approvedClaims,
    });
    expect(allowed.canApprove).toBe(true);

    const edited = resolveStatusAfterContentEdit('APPROVED', true);
    expect(edited.clearedApproval).toBe(true);
    expect(edited.nextStatus).toBe('AWAITING_APPROVAL');

    expect(() => assertDraftEditable('SENT')).toThrow();
    expect(() => assertDraftEditable('REJECTED')).toThrow();
  });
});
