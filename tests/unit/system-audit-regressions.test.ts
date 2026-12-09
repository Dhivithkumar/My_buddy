import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectWebsiteCandidates,
  evaluateDedupMatch,
  normalizeBusinessName,
  normalizePhoneNumber,
  parseDenylistDomains,
} from '../../src/core';
import { CampaignConfigSchema } from '../../src/shared/schemas';
import { validateCampaignMvpBounds } from '../../src/core/campaigns/campaign-rules';
import { JobRepository } from '../../src/db/job-repo';
import {
  computeDeterministicLeadScore,
  validateWeightsConfig,
  WEIGHTS_V1,
} from '../../src/core/scoring';
import { sanitizeSpreadsheetText } from '../../src/core/export';
import { findUnboundFactualSentences } from '../../src/core/outreach/claim-extractor';
import { lintOutreachDraft } from '../../src/core/outreach/lint';
import {
  computeSendWindowBounds,
  resolveRecipientTimezone,
} from '../../src/core/outreach/send-window';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';
import { researchBusinessWebPresence } from '../../src/worker/webintel/research-pipeline';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-audit-unit-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('System Audit Regression & Edge-Case Suite', () => {
  it('DEFECT-01: neutralizes CR, LF, tab, and whitespace-padded spreadsheet formula triggers while keeping plain negative numbers intact', () => {
    expect(sanitizeSpreadsheetText('=CMD|" /C calc"!A0').startsWith("'")).toBe(true);
    expect(sanitizeSpreadsheetText('+1+1').startsWith("'")).toBe(true);
    expect(sanitizeSpreadsheetText('@SUM(1,1)').startsWith("'")).toBe(true);
    expect(sanitizeSpreadsheetText('\t=1+1').startsWith("'")).toBe(true);
    expect(sanitizeSpreadsheetText('\r=1+1').startsWith("'")).toBe(true);
    expect(sanitizeSpreadsheetText('\n=HYPERLINK("http://evil")').startsWith("'")).toBe(true);
    expect(sanitizeSpreadsheetText('   =CMD|calc').startsWith("'")).toBe(true);
    expect(sanitizeSpreadsheetText('-1+1').startsWith("'")).toBe(true);
    expect(sanitizeSpreadsheetText('-42.5')).toBe('-42.5');
  });

  it('DEFECT-02: blocks Blueprint-prohibited loss claims, broken-site claims, and invented revenue numbers in lintOutreachDraft & findUnboundFactualSentences', () => {
    const baseProfile = {
      yourName: 'Alex Kumar',
      businessName: 'BrightWeb Desk',
      physicalAddress: '42 MG Road, Coimbatore 641001',
      email: 'alex@brightweb.example',
    };

    const losingCustomers = lintOutreachDraft({
      subject: 'Quick website note',
      bodyText:
        'Hi team,\nYou are losing customers every day without booking.\n\n42 MG Road, Coimbatore 641001\nReply STOP to opt out.',
      recipientEmail: 'owner@clinic.example',
      profile: baseProfile,
    });
    expect(losingCustomers.passed).toBe(false);
    expect(losingCustomers.errors.length).toBeGreaterThan(0);

    const brokenSite = lintOutreachDraft({
      subject: 'Mobile note',
      bodyText:
        'Hi team,\nYour website is broken on mobile devices.\n\n42 MG Road, Coimbatore 641001\nReply STOP to opt out.',
      recipientEmail: 'owner@clinic.example',
      profile: baseProfile,
    });
    expect(brokenSite.passed).toBe(false);

    const revenueClaim = lintOutreachDraft({
      subject: 'Booking idea',
      bodyText:
        'Hi team,\nFixing this will add $5,000 in monthly revenue for your clinic.\n\n42 MG Road, Coimbatore 641001\nReply STOP to opt out.',
      recipientEmail: 'owner@clinic.example',
      profile: baseProfile,
    });
    expect(revenueClaim.passed).toBe(false);

    const unbound = findUnboundFactualSentences(
      'You are losing customers and missing ₹50,000 monthly revenue right now.',
      [],
      [],
    );
    expect(unbound.length).toBeGreaterThan(0);
  });

  it('DEFECT-03: rejects NaN weights, cancelling negative weights, and out-of-range insufficientEvidenceNormalizedValue', () => {
    expect(() =>
      validateWeightsConfig({
        ...WEIGHTS_V1,
        serviceFit: Number.NaN,
      }),
    ).toThrow();

    expect(() =>
      validateWeightsConfig({
        ...WEIGHTS_V1,
        serviceFit: -10,
        websiteOpportunity: 55,
      }),
    ).toThrow();

    expect(() =>
      validateWeightsConfig({
        ...WEIGHTS_V1,
        insufficientEvidenceNormalizedValue: 2,
      }),
    ).toThrow();

    expect(() =>
      computeDeterministicLeadScore({
        business: {
          businessId: 'b1',
          categoryCode: 'dental',
          categoryIsActive: true,
          city: 'Austin',
          state: 'TX',
          countryCode: 'US',
          lat: 30.26,
          lon: -97.74,
          addressJson: '{}',
          websiteClassification: 'INSUFFICIENT_EVIDENCE',
          websiteHasCheckedFact: false,
          primarySourceCodes: ['overture'],
        },
        campaignId: null,
        opportunities: [],
        contacts: [],
        targetAreas: [],
        weightsConfig: {
          ...WEIGHTS_V1,
          serviceFit: Number.NaN,
        },
      }),
    ).toThrow();
  });

  it('DEFECT-04: preserves INSUFFICIENT_EVIDENCE (never false NO_WEBSITE_FOUND) when Overture/Foursquare/CSV supplied website times out on first check', async () => {
    const dir = createTempDir();
    const db = openDatabase({ dbPath: path.join(dir, 'defect04.db') });
    try {
      runMigrations(db);
      const businessRepo = new BusinessRepository(db);
      const denylist = parseDenylistDomains('facebook.com\njustdial.com');

      businessRepo.ingestCandidatesBatch(
        [
          {
            sourceCode: 'overture',
            sourceRef: 'ovt-timeout-1',
            recordLicence: 'CDLA-Permissive-2.0',
            displayName: 'Overture Timeout Dental',
            categoryCode: 'dental',
            lat: 11.1,
            lon: 77.3,
            address: { street: '10 Avinashi Rd', postcode: '641602' },
            city: 'Tiruppur',
            state: 'Tamil Nadu',
            countryCode: 'IN',
            phoneRaw: '+91 421 222 1111',
            websiteRaw: 'https://overture-timeout-clinic-test.in',
            emailRaw: null,
            notes: null,
            rawPayload: { id: 'ovt-timeout-1', websites: ['https://overture-timeout-clinic-test.in'] },
          },
        ],
        {
          campaignId: null,
          denylistDomains: denylist,
          fallbackCountryCode: 'IN',
        },
      );

      const bizRow = db
        .prepare<[], { id: string }>('SELECT id FROM business LIMIT 1')
        .get()!;

      const candidatesInfo = collectWebsiteCandidates({
        businessWebsiteRaw: 'https://overture-timeout-clinic-test.in',
        businessEmailRaw: null,
        rawRecords: [
          {
            sourceCode: 'overture',
            payloadJson: JSON.stringify({ websites: ['https://overture-timeout-clinic-test.in'] }),
          },
        ],
        denylist,
      });
      expect(candidatesInfo.hasNonDenylistedOsmTag).toBe(true);

      const timeoutDnsAdapter: DnsAndTlsAdapter = {
        async resolvePublicIps() {
          return {
            ok: false,
            addresses: [],
            failureCategory: 'dns_timeout',
            reason: 'Simulated transient timeout',
          };
        },
        async inspectDomainDns() {
          return {
            checked: true,
            hasAddressRecords: true,
            aRecords: ['93.184.216.34'],
            aaaaRecords: [],
            mxHosts: [],
            hasValidMx: false,
            hasNullMx: false,
            errorCode: 'ETIMEDOUT',
          };
        },
        async inspectTls() {
          return {
            checked: false,
            valid: false,
            authorizedError: 'timeout',
            subjectCn: null,
            subjectAltNames: [],
          };
        },
      };

      const res = await researchBusinessWebPresence(db, bizRow.id, {
        denylist,
        dnsTlsAdapter: timeoutDnsAdapter,
        nowIso: '2026-11-27T06:00:00.000Z',
      });
      expect(res.overallClassification).toBe('INSUFFICIENT_EVIDENCE');
      expect(res.overallClassification).not.toBe('NO_WEBSITE_FOUND');
    } finally {
      db.close();
    }
  });

  it('validates normalization, timezone boundary edge cases (0,0 / out-of-range / DST), and dedup tie-breaks', () => {
    expect(normalizeBusinessName('  Sri Murugan   Textiles Pvt. Ltd.  ')).toBe('sri murugan textiles');
    expect(normalizeBusinessName('ஸ்ரீ முருகன் & Co.')).toContain('ஸ்ரீ');
    expect(normalizeBusinessName('Café Décor')).toBe('cafe decor');

    // Never guesses country code without + or ISO country context
    expect(normalizePhoneNumber('9876543210', null).e164).toBeNull();
    expect(normalizePhoneNumber('9876543210', 'IN').e164).toBe('+919876543210');

    expect(resolveRecipientTimezone({ lat: 0, lon: 0 }).confidence).toBe('unknown');
    expect(resolveRecipientTimezone({ lat: 95, lon: 10 }).confidence).toBe('unknown');
    expect(resolveRecipientTimezone({ lat: null, lon: 77 }).confidence).toBe('unknown');

    // DST check: America/New_York during EDT (July -> UTC-4) vs EST (Dec -> UTC-5)
    const summer = computeSendWindowBounds('America/New_York', '2026-07-15T14:00:00.000Z');
    expect(summer.inWindowNow).toBe(true);
    const winter = computeSendWindowBounds('America/New_York', '2026-12-15T14:00:00.000Z');
    expect(winter.inWindowNow).toBe(false);

    const phoneMismatch = evaluateDedupMatch(
      {
        displayName: 'Alpha Bakery',
        nameNorm: 'alpha bakery',
        categoryCode: 'bakery',
        lat: 11.0,
        lon: 77.0,
        geohash7: 'tdr1234',
        address: {},
        city: 'Tiruppur',
        state: 'TN',
        countryCode: 'IN',
        primaryPhoneE164: '+914212221111',
        primaryPhoneRaw: '+914212221111',
        registrableDomain: null,
        websiteRaw: null,
        emailRaw: null,
        notes: null,
      },
      {
        sameSourceBusinessId: null,
        phoneMatches: [
          {
            id: 'biz-existing',
            displayName: 'Zeta Auto Garage',
            nameNorm: 'zeta auto garage',
            lat: 11.0,
            lon: 77.0,
            geohash7: 'tdr1234',
            primaryPhoneE164: '+914212221111',
            registrableDomain: null,
            mergedIntoId: null,
          },
        ],
        domainMatches: [],
        geoNeighborMatches: [],
      },
    );
    expect(phoneMismatch.action).toBe('review_candidate');
  });

  it('reclaims expired worker leases idempotently and enforces consistent 1-city / 3-category MVP bounds across schema and worker', () => {
    const twoLocations = [
      { country: 'India', state: 'Tamil Nadu', city: 'Tirupur' },
      { country: 'India', state: 'Tamil Nadu', city: 'Coimbatore' },
    ];
    expect(
      CampaignConfigSchema.safeParse({
        locations: twoLocations,
        categoryCodes: ['dental'],
        serviceCodes: ['web_basic'],
        targetCount: 50,
        websiteFilter: 'all',
        minScore: 50,
        contactRequirement: 'any',
      }).success,
    ).toBe(false);

    expect(
      CampaignConfigSchema.safeParse({
        locations: [twoLocations[0]],
        categoryCodes: ['dental', 'restaurant', 'real_estate', 'auto_workshop'],
        serviceCodes: ['web_basic'],
        targetCount: 50,
        websiteFilter: 'all',
        minScore: 50,
        contactRequirement: 'any',
      }).success,
    ).toBe(false);

    expect(
      validateCampaignMvpBounds('Test Campaign', {
        locations: twoLocations,
        categoryCodes: ['dental', 'restaurant', 'real_estate', 'auto_workshop'],
        targetCount: 250,
      }),
    ).toHaveLength(3);

    const db = openDatabase({ dbPath: ':memory:' });
    try {
      runMigrations(db);
      const jobRepo = new JobRepository(db);
      const t0 = 1_700_000_000_000;
      const first = jobRepo.enqueueJob(
        'dummy',
        { label: 'crash-test' },
        { nowMs: t0, maxAttempts: 3, dedupeKey: 'crash-dedupe-1' },
      );
      const duplicateActive = jobRepo.enqueueJob(
        'dummy',
        { label: 'crash-test' },
        { nowMs: t0 + 100, maxAttempts: 3, dedupeKey: 'crash-dedupe-1' },
      );
      expect(duplicateActive.id).toBe(first.id);

      const claimed = jobRepo.claimNextJob('worker-a', 5_000, t0 + 200);
      expect(claimed?.id).toBe(first.id);
      expect(claimed?.attempts).toBe(1);

      const reclaimed = jobRepo.reclaimExpiredLeases(t0 + 10_000);
      expect(reclaimed).toBe(1);
      const afterCrash = jobRepo.getById(first.id);
      expect(afterCrash?.status).toBe('queued');
      expect(afterCrash?.leaseOwner).toBeNull();

      const resumed = jobRepo.claimNextJob('worker-b', 5_000, t0 + 10_100);
      expect(resumed?.id).toBe(first.id);
      expect(resumed?.attempts).toBe(2);
    } finally {
      db.close();
    }
  });
});
