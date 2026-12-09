import { describe, expect, it } from 'vitest';
import {
  buildRfc2822MimeMessage,
  computeDraftContentHash,
  evaluateSendPreconditions,
  GMAIL_SEND_SCOPE,
  type SendGuardEvaluationInput,
} from '../../../src/core/outreach';

const VALID_PROFILE = {
  yourName: 'Dhivith Kumar',
  businessName: 'Bright Local Studio',
  physicalAddress: '42 MG Road, Bengaluru 560001',
  email: 'hello@brightlocal.in',
};

function makeValidSendInput(): SendGuardEvaluationInput {
  const subject = 'Quick note on Dental Care site';
  const bodyText = `Hi team,\n\nWe observed no booking form on your site.\n\n${VALID_PROFILE.physicalAddress}\nReply STOP to opt out.`;
  const bodyHtml = `<p>Hi team,</p><p>${VALID_PROFILE.physicalAddress}<br/>Reply STOP to opt out.</p>`;
  const toEmail = 'info@dentalcare.in';
  const contentHash = computeDraftContentHash(subject, bodyText, bodyHtml, toEmail);

  return {
    draft: {
      id: 'draft_1',
      businessId: 'biz_1',
      toEmail,
      subject,
      bodyText,
      bodyHtml,
      status: 'APPROVED',
      contentHash,
    },
    confirmTicket: {
      draftId: 'draft_1',
      contentHash,
      expiresAt: '2026-11-26T12:10:00.000Z',
    },
    submittedConfirmToken: 'tok_abc',
    expectedConfirmToken: 'tok_abc',
    gmailConnected: true,
    gmailScopes: [GMAIL_SEND_SCOPE],
    businessCountryCode: 'IN',
    businessDoNotContact: false,
    websiteDomain: 'dentalcare.in',
    businessPhone: '+919800011223',
    contactVerificationLevel: 'published_on_official_site',
    contactHasPublishedEvidence: true,
    suppressions: [],
    claims: [{ id: 'c1', claimText: 'no booking form on your site', factId: 'f1', humanApproved: true }],
    facts: [
      {
        id: 'f1',
        key: 'booking_link',
        valueJson: '"missing"',
        status: 'verified',
        evidenceIdsJson: '["ev_1"]',
        sourceRank: 1,
        hasConflict: false,
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    ],
    limits: {
      dailySendCap: 20,
      minSendIntervalSeconds: 120,
      allowedCountries: ['IN'],
      sendsToday: 3,
      sendsRemainingToday: 17,
      lastSentAt: '2026-11-26T11:55:00.000Z',
    },
    lastBusinessContactedAtIso: null,
    acknowledgeRecentContact: false,
    profile: VALID_PROFILE,
    nowIso: '2026-11-26T12:00:00.000Z',
  };
}

describe('Phase 5 RFC 2822 MIME builder & Send Guard Enforcement', () => {
  it('constructs strict RFC 2822 multipart/alternative MIME with List-Unsubscribe and strips header CRLF injection', () => {
    const mime = buildRfc2822MimeMessage({
      fromName: 'Dhivith Kumar',
      fromEmail: 'hello@brightlocal.in',
      toName: 'Shree Sai Clinic',
      toEmail: 'care@shreesai.in',
      subject: "Quick update — Shree Sai's clinic\r\nBcc: evil@attacker.com",
      bodyText: 'Hello!\n\n42 MG Road, Bengaluru\nReply STOP to opt out.',
      bodyHtml: '<p>Hello!</p><p>Reply STOP to opt out.</p>',
      boundarySeed: 'test123',
    });

    expect(mime.rawMime).toContain('List-Unsubscribe: <mailto:hello@brightlocal.in?subject=unsubscribe>');
    expect(mime.rawMime).toContain('Content-Type: multipart/alternative; boundary="mybuddy_test123"');
    expect(mime.rawMime).not.toContain('\r\nBcc: evil@attacker.com');
    expect(mime.rawMime).toContain('=?UTF-8?B?');

    const decoded = Buffer.from(mime.rawBase64Url, 'base64url').toString('utf8');
    expect(decoded).toBe(mime.rawMime);
  });

  it('allows valid IN contact and blocks unknown country, guessed email, suppressed domain, cap, spacing & 90d repeat', () => {
    const valid = evaluateSendPreconditions(makeValidSendInput());
    expect(valid.allowed).toBe(true);

    // Unknown country strictly blocked even though recipient ends in .in
    const unknownCountry = makeValidSendInput();
    unknownCountry.businessCountryCode = null;
    expect(evaluateSendPreconditions(unknownCountry).allowed).toBe(false);

    // Non-allowlisted country blocked
    const usCountry = makeValidSendInput();
    usCountry.businessCountryCode = 'US';
    expect(evaluateSendPreconditions(usCountry).allowed).toBe(false);

    // Guessed / syntax-only email blocked
    const guessedEmail = makeValidSendInput();
    guessedEmail.contactVerificationLevel = 'domain_exists';
    guessedEmail.contactHasPublishedEvidence = false;
    expect(evaluateSendPreconditions(guessedEmail).allowed).toBe(false);

    // Domain suppression blocks matching domain
    const suppressedDomain = makeValidSendInput();
    suppressedDomain.suppressions = [
      {
        id: 'sup_1',
        valueNorm: 'dentalcare.in',
        entityType: 'domain',
        reason: 'opt_out',
        sourceRef: null,
        createdAt: '2026-11-25T00:00:00.000Z',
      },
    ];
    expect(evaluateSendPreconditions(suppressedDomain).allowed).toBe(false);

    // Daily cap blocked
    const capped = makeValidSendInput();
    capped.limits.sendsToday = 20;
    expect(evaluateSendPreconditions(capped).allowed).toBe(false);

    // Min spacing < 120s blocked
    const tooFast = makeValidSendInput();
    tooFast.limits.lastSentAt = '2026-11-26T11:59:10.000Z';
    expect(evaluateSendPreconditions(tooFast).allowed).toBe(false);

    // 90-day contacted requires acknowledgment
    const recent = makeValidSendInput();
    recent.lastBusinessContactedAtIso = '2026-11-10T00:00:00.000Z';
    expect(evaluateSendPreconditions(recent).allowed).toBe(false);
    recent.acknowledgeRecentContact = true;
    expect(evaluateSendPreconditions(recent).allowed).toBe(true);
  });
});
