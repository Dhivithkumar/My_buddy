import { describe, expect, it, vi } from 'vitest';
import {
  isContactSendable,
  isContactVerifiedForUi,
  pickHigherVerificationLevel,
  resolveEmailVerificationLevel,
} from '../../src/core/contacts/verify-rules';
import {
  extractDomainFromEmail,
  normalizeDomainForSuppression,
  normalizeEmailForSuppression,
  normalizePhoneForSuppression,
  matchSuppression,
} from '../../src/core/outreach/suppression';
import { isCountryAllowedForOutreach } from '../../src/core/outreach/country-policy';
import { computeDraftContentHash, GMAIL_SEND_SCOPE } from '../../src/core/outreach';
import { executeGuardedSend } from '../../src/core/outreach/sender';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import {
  invalidateAllQueuedScheduledSends,
  invalidateScheduledSendsByBusiness,
  invalidateScheduledSendsByDraft,
  invalidateScheduledSendsBySuppression,
} from '../../src/db/repo/scheduled-invalidation';
import { ScheduledSendRepository } from '../../src/db/repo/scheduled-send-repo';
import { ScheduledSendRunner } from '../../src/main/outreach/scheduled-send-runner';
import type { MainGmailSender } from '../../src/main/gmail/send';
import type { SendGuardEvaluationInput } from '../../src/core/outreach/types';

function makeMinimalGuardInput(overrides: Partial<SendGuardEvaluationInput> = {}): SendGuardEvaluationInput {
  const subject = 'Quick note';
  const bodyText = 'Body text.\n42 MG Road\nReply STOP to opt out.';
  const bodyHtml = '<p>Body text.</p><p>42 MG Road<br/>Reply STOP to opt out.</p>';
  const toEmail = 'owner@clinic-cov.in';
  const contentHash = computeDraftContentHash(subject, bodyText, bodyHtml, toEmail);

  return {
    draft: {
      id: 'draft_cov_1',
      businessId: 'biz_cov_1',
      toEmail,
      subject,
      bodyText,
      bodyHtml,
      status: 'APPROVED',
      contentHash,
    },
    confirmTicket: {
      draftId: 'draft_cov_1',
      contentHash,
      expiresAt: '2026-11-27T10:30:00.000Z',
    },
    submittedConfirmToken: 'tok_cov_123456',
    expectedConfirmToken: 'tok_cov_123456',
    gmailConnected: true,
    gmailScopes: [GMAIL_SEND_SCOPE],
    businessCountryCode: 'IN',
    businessDoNotContact: false,
    websiteDomain: 'clinic-cov.in',
    businessPhone: '+914212220001',
    contactVerificationLevel: 'published_on_official_site',
    contactHasPublishedEvidence: true,
    suppressions: [],
    claims: [{ id: 'cl_1', claimText: 'Clinic in Tiruppur', factId: 'fact_1', humanApproved: true }],
    facts: [
      {
        id: 'fact_1',
        key: 'no_website_found_in_checked_sources',
        valueJson: 'true',
        status: 'verified',
        evidenceIdsJson: '["ev_1"]',
        sourceRank: 1,
        hasConflict: false,
        createdAt: '2026-11-27T08:00:00.000Z',
      },
    ],
    limits: {
      dailySendCap: 20,
      minSendIntervalSeconds: 120,
      allowedCountries: ['IN'],
      sendsToday: 0,
      sendsRemainingToday: 20,
      lastSentAt: null,
    },
    lastBusinessContactedAtIso: null,
    acknowledgeRecentContact: false,
    profile: {
      yourName: 'Alex Kumar',
      businessName: 'Bright Studio',
      physicalAddress: '42 MG Road',
      email: 'alex@brightstudio-test.in',
    },
    nowIso: '2026-11-27T09:30:00.000Z',
    ...overrides,
  };
}

describe('Critical Safety & Release Blocker Branch Coverage', () => {
  it('covers contact verification precedence, sendability gates, and UI verified badge bar', () => {
    expect(
      resolveEmailVerificationLevel({
        dns: null,
        publishedOnOfficialSite: false,
        hasOfficialEvidenceId: false,
        existingLevel: 'human_confirmed',
      }),
    ).toBe('human_confirmed');
    expect(
      resolveEmailVerificationLevel({
        dns: null,
        publishedOnOfficialSite: true,
        hasOfficialEvidenceId: true,
        existingLevel: 'invalid',
      }),
    ).toBe('invalid');
    expect(
      resolveEmailVerificationLevel({
        dns: {
          checked: true,
          hasAddressRecords: true,
          aRecords: ['1.2.3.4'],
          aaaaRecords: [],
          mxHosts: [],
          hasValidMx: false,
          hasNullMx: false,
        },
        publishedOnOfficialSite: true,
        hasOfficialEvidenceId: true,
      }),
    ).toBe('invalid');
    expect(
      resolveEmailVerificationLevel({
        dns: {
          checked: true,
          hasAddressRecords: true,
          aRecords: ['1.2.3.4'],
          aaaaRecords: [],
          mxHosts: [],
          hasValidMx: false,
          hasNullMx: false,
          errorCode: 'ETIMEOUT',
        },
        publishedOnOfficialSite: false,
        hasOfficialEvidenceId: false,
      }),
    ).toBe('domain_exists');
    expect(
      resolveEmailVerificationLevel({
        dns: null,
        publishedOnOfficialSite: true,
        hasOfficialEvidenceId: true,
      }),
    ).toBe('published_on_official_site');
    expect(
      resolveEmailVerificationLevel({
        dns: null,
        publishedOnOfficialSite: false,
        hasOfficialEvidenceId: false,
      }),
    ).toBe('syntax_valid');

    expect(pickHigherVerificationLevel('invalid', 'human_confirmed')).toBe('human_confirmed');
    expect(pickHigherVerificationLevel('human_confirmed', 'invalid')).toBe('human_confirmed');
    expect(pickHigherVerificationLevel('invalid', 'mx_present')).toBe('invalid');

    expect(isContactVerifiedForUi('published_on_official_site')).toBe(true);
    expect(isContactVerifiedForUi('human_confirmed')).toBe(true);
    expect(isContactVerifiedForUi('mx_present')).toBe(false);
    expect(isContactSendable('mx_present', false)).toBe(false);
    expect(isContactSendable('mx_present', true)).toBe(true);
  });

  it('covers suppression normalizers and DNC / email / domain / phone match branches', () => {
    expect(normalizeEmailForSuppression(null)).toBeNull();
    expect(normalizeEmailForSuppression('invalid-no-at')).toBeNull();
    expect(extractDomainFromEmail('bad')).toBeNull();
    expect(extractDomainFromEmail('Owner@WWW.Clinic-Cov.IN')).toBe('clinic-cov.in');
    expect(normalizeDomainForSuppression(undefined)).toBeNull();
    expect(normalizeDomainForSuppression('https://www.Clinic-Cov.in/about')).toBe('clinic-cov.in');
    expect(normalizePhoneForSuppression(null)).toBeNull();
    expect(normalizePhoneForSuppression('123')).toBeNull();
    expect(normalizePhoneForSuppression('+91 421-222-0001')).toBe('914212220001');

    const dncHit = matchSuppression(
      { businessDoNotContact: true, email: 'a@b.in', domain: 'b.in', phone: null },
      [],
    );
    expect(dncHit.suppressed).toBe(true);
    expect(dncHit.matchedField).toBe('do_not_contact');

    const phoneHit = matchSuppression(
      { businessDoNotContact: false, email: null, domain: null, phone: '+91 421 222 0001' },
      [
        {
          id: 'sup_p1',
          entityType: 'phone',
          valueNorm: '+914212220001',
          reason: 'opt_out',
          sourceRef: null,
          createdAt: '2026-11-27T00:00:00Z',
        },
      ],
    );
    expect(phoneHit.suppressed).toBe(true);
    expect(phoneHit.matchedField).toBe('phone');
  });

  it('covers country allowlist enforcement across empty, unknown, blocked, and valid ISO codes', () => {
    expect(isCountryAllowedForOutreach('IN', []).allowed).toBe(false);
    expect(isCountryAllowedForOutreach(null, ['IN']).allowed).toBe(false);
    expect(isCountryAllowedForOutreach('INDIA', ['IN']).allowed).toBe(false);
    expect(isCountryAllowedForOutreach('GB', ['IN']).allowed).toBe(false);
    expect(isCountryAllowedForOutreach('in', ['IN'])).toEqual({
      allowed: true,
      normalizedCountry: 'IN',
      reason: null,
    });
  });

  it('covers executeGuardedSend blocker, lock-denied, and transport-failure recording paths', async () => {
    const recordFailure = vi.fn();
    const recordSuccess = vi.fn();

    const blocked = await executeGuardedSend({
      guardInput: makeMinimalGuardInput({ gmailConnected: false }),
      acquireSendLock: () => ({ acquired: true }),
      transportSend: async () => ({ providerMessageId: 'm1', threadId: 't1' }),
      recordSuccess,
      recordFailure,
      fromName: 'Alex',
      fromEmail: 'alex@brightstudio-test.in',
      toName: 'Cov Clinic',
      idempotencyKey: 'idem_1',
    });
    expect(blocked.sent).toBe(false);
    expect(blocked.blockers.length).toBeGreaterThan(0);

    const lockDenied = await executeGuardedSend({
      guardInput: makeMinimalGuardInput(),
      acquireSendLock: () => ({ acquired: false, reason: 'Already locked' }),
      transportSend: async () => ({ providerMessageId: 'm1', threadId: 't1' }),
      recordSuccess,
      recordFailure,
      fromName: 'Alex',
      fromEmail: 'alex@brightstudio-test.in',
      toName: 'Cov Clinic',
      idempotencyKey: 'idem_2',
    });
    expect(lockDenied.sent).toBe(false);
    expect(lockDenied.errorMessage).toBe('Already locked');

    const transportErr = await executeGuardedSend({
      guardInput: makeMinimalGuardInput(),
      acquireSendLock: () => ({ acquired: true }),
      transportSend: async () => {
        throw new Error('502 Bad Gateway');
      },
      recordSuccess,
      recordFailure,
      fromName: 'Alex',
      fromEmail: 'alex@brightstudio-test.in',
      toName: 'Cov Clinic',
      idempotencyKey: 'idem_3',
    });
    expect(transportErr.sent).toBe(false);
    expect(transportErr.errorMessage).toContain('502 Bad Gateway');
    expect(recordFailure).toHaveBeenCalledTimes(1);
    expect(recordSuccess).not.toHaveBeenCalled();
  });

  it('covers durable scheduled-send cascade invalidation (business/domain/phone/global) and ScheduledSendRunner rolling', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    try {
      runMigrations(db);
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, primary_phone_e164, registrable_domain, status, do_not_contact, created_at, updated_at)
         VALUES ('b_sched', 'Sched Clinic', 'sched clinic', 'dental', 'Tiruppur', 'IN', '+914212220099', 'schedclinic-test.in', 'qualified', 0, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO contact_point (id, business_id, type, value, value_norm, verification_level, is_primary, suppressed, created_at, updated_at)
         VALUES ('cp_sched', 'b_sched', 'email', 'hello@schedclinic-test.in', 'hello@schedclinic-test.in', 'human_confirmed', 1, 0, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO draft (id, business_id, contact_point_id, channel, tone, language, subject, body, body_html, status, content_hash, created_at, updated_at)
         VALUES ('dr_sched', 'b_sched', 'cp_sched', 'email', 'consultative', 'en', 'Hi', 'Body', '<p>Body</p>', 'APPROVED', 'hash_s1', '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
      ).run();

      const repo = new ScheduledSendRepository(db);
      const baseSchedInput = {
        draftId: 'dr_sched',
        businessId: 'b_sched',
        recipientTimezone: 'Asia/Kolkata',
        timezoneConfidence: 'high' as const,
        status: 'queued' as const,
        nextWindowStartUtc: '2026-11-27T04:00:00.000Z',
        nextWindowEndUtc: '2026-11-27T06:00:00.000Z',
        approvedContentHash: 'hash_s1',
        authorizedContactPointId: 'cp_sched',
        authorizedToEmail: 'hello@schedclinic-test.in',
        authorizedCountryCode: 'IN',
        authorizedCountryPolicyTier: 'standard_in',
        authorizedTimezone: 'Asia/Kolkata',
        authorizedLegalVerified: false,
        userConfirmedAt: '2026-11-27T03:00:00.000Z',
      };
      const q1 = repo.upsertScheduledSend(baseSchedInput);

      // Expired window rolls forward on tick
      const mockSender = {
        sendAuthorizedScheduledDraft: vi.fn(async () => ({
          sent: true,
          invalidated: false,
          deferred: false,
        })),
      } as unknown as MainGmailSender;
      const runner = new ScheduledSendRunner(db, mockSender, undefined, 10_000);
      runner.start();
      runner.stop();
      const tickRes = await runner.tick('2026-11-27T12:00:00.000Z');
      expect(tickRes.rolled).toBe(1);

      // Verify all invalidation triggers cleanly invalidate queued/blocked entries
      expect(invalidateScheduledSendsBySuppression(db, 'phone', '+914212220099')).toBe(1);
      expect(repo.getById(q1.id)?.status).toBe('invalidated');

      // Re-queue and test domain, business, draft, and global invalidations
      repo.upsertScheduledSend({
        ...baseSchedInput,
        nextWindowStartUtc: '2026-11-28T04:00:00.000Z',
        nextWindowEndUtc: '2026-11-28T06:00:00.000Z',
      });
      expect(invalidateScheduledSendsBySuppression(db, 'domain', 'schedclinic-test.in')).toBe(1);
      expect(repo.getById(q1.id)?.status).toBe('invalidated');

      repo.upsertScheduledSend({
        ...baseSchedInput,
        nextWindowStartUtc: '2026-11-28T04:00:00.000Z',
        nextWindowEndUtc: '2026-11-28T06:00:00.000Z',
      });
      expect(invalidateScheduledSendsByBusiness(db, 'b_sched', 'DNC toggled')).toBe(1);
      expect(repo.getById(q1.id)?.status).toBe('invalidated');

      repo.upsertScheduledSend({
        ...baseSchedInput,
        nextWindowStartUtc: '2026-11-28T04:00:00.000Z',
        nextWindowEndUtc: '2026-11-28T06:00:00.000Z',
      });
      expect(invalidateScheduledSendsByDraft(db, 'dr_sched', 'Draft edited')).toBe(1);
      expect(invalidateAllQueuedScheduledSends(db, 'Global reset')).toBe(0);
      expect(repo.getById(q1.id)?.status).toBe('invalidated');
    } finally {
      db.close();
    }
  });
});
