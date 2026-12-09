import { describe, expect, it } from 'vitest';
import {
  buildCandidateDomainProbes,
  classifyWebsiteCandidate,
  computeOwnershipScore,
  extractHtmlSignals,
  NO_WEBSITE_DISPLAY_TEXT,
  resolveBusinessOverallWebsiteClass,
  type FetchCheckObservation,
} from '../../src/core';

function makeOkObservation(overrides: Partial<FetchCheckObservation> = {}): FetchCheckObservation {
  return {
    requestedUrl: 'https://kovaitextiles.in/',
    finalUrl: 'https://kovaitextiles.in/',
    status: 200,
    https: true,
    redirects: [],
    fetchMs: 120,
    truncatedBody: false,
    failureCategory: null,
    errorMessage: null,
    lastModifiedHeader: null,
    dns: {
      checked: true,
      hasAddressRecords: true,
      aRecords: ['1.2.3.4'],
      aaaaRecords: [],
      mxHosts: ['mail.kovaitextiles.in'],
      hasValidMx: true,
      hasNullMx: false,
    },
    tls: {
      checked: true,
      valid: true,
      subjectAltNames: ['kovaitextiles.in'],
    },
    isTargetFailure: false,
    ...overrides,
  };
}

describe('Phase 3 ownership scoring & 6-state classification', () => {
  it('computes exact Blueprint ownership weights (+25/+30/+20/+15/+10/-100/-60)', () => {
    const html = `
      <html>
        <head>
          <meta name="viewport" content="width=device-width" />
          <title>Kovai Dental Studio</title>
        </head>
        <body>
          <p>RS Puram, Coimbatore 641002</p>
          <a href="tel:+914222543210">Call</a>
        </body>
      </html>
    `;
    const signals = extractHtmlSignals(html, 'https://kovaidental.in/');
    const score = computeOwnershipScore({
      business: {
        displayName: 'Kovai Dental Studio',
        nameNorm: 'kovai dental studio',
        primaryPhoneE164: '+914222543210',
        countryCode: 'IN',
        city: 'Coimbatore',
        addressJson: JSON.stringify({ street: 'RS Puram', postalCode: '641002' }),
        osmEmailDomains: ['kovaidental.in'],
      },
      candidateDomain: 'kovaidental.in',
      sourceOrigin: 'osm_tag',
      isDenylisted: false,
      signals,
    });

    // 25 (osm) + 30 (phone) + 20 (name) + 15 (pin/locality) + 10 (osm email domain) = 100
    expect(score.rawScore).toBe(100);
    expect(score.clampedScore).toBe(100);

    const parked = computeOwnershipScore({
      business: {
        displayName: 'Kovai Dental Studio',
        nameNorm: 'kovai dental studio',
        primaryPhoneE164: null,
        countryCode: 'IN',
        city: 'Coimbatore',
        addressJson: '{}',
        osmEmailDomains: [],
      },
      candidateDomain: 'kovaidental.in',
      sourceOrigin: 'osm_tag',
      isDenylisted: false,
      signals: extractHtmlSignals(
        '<title>This domain is for sale</title><p>Buy this domain today</p>',
        'https://kovaidental.in/',
      ),
    });
    expect(parked.rawScore).toBe(-35); // +25 - 60
    expect(parked.clampedScore).toBe(0);

    const denied = computeOwnershipScore({
      business: {
        displayName: 'Kovai Dental Studio',
        nameNorm: 'kovai dental studio',
        primaryPhoneE164: '+914222543210',
        countryCode: 'IN',
        city: 'Coimbatore',
        addressJson: '{}',
        osmEmailDomains: [],
      },
      candidateDomain: 'justdial.com',
      sourceOrigin: 'osm_tag',
      isDenylisted: true,
      signals,
    });
    expect(denied.rawScore).toBeLessThan(0);
    expect(denied.clampedScore).toBe(0);
  });

  it('classifies CONFIRMED_OFFICIAL_WEBSITE, WEBSITE_POSSIBLY_OUTDATED, and WEBSITE_FOUND_BUT_UNVERIFIED', () => {
    const goodSignals = extractHtmlSignals(
      '<meta name="viewport" content="width=device-width"/><title>Kovai Knitwear</title><p>© 2025</p>',
      'https://kovaiknitwear.in/',
    );
    const strongOwnership = computeOwnershipScore({
      business: {
        displayName: 'Kovai Knitwear',
        nameNorm: 'kovai knitwear',
        primaryPhoneE164: '+914212233445',
        countryCode: 'IN',
        city: 'Tiruppur',
        addressJson: JSON.stringify({ postalCode: '641601' }),
        osmEmailDomains: [],
      },
      candidateDomain: 'kovaiknitwear.in',
      sourceOrigin: 'osm_tag',
      isDenylisted: false,
      signals: extractHtmlSignals(
        '<meta name="viewport" content="width=device-width"/><title>Kovai Knitwear</title><p>Tiruppur 641601 +91 421 2233445 © 2025</p>',
        'https://kovaiknitwear.in/',
      ),
    });

    const confirmed = classifyWebsiteCandidate({
      observation: makeOkObservation(),
      signals: goodSignals,
      ownership: strongOwnership,
      priorAttemptCount: 0,
      priorFirstFailureAt: null,
      nowIso: '2026-11-26T10:00:00.000Z',
      currentYear: 2026,
    });
    expect(confirmed.classification).toBe('CONFIRMED_OFFICIAL_WEBSITE');

    // Legacy outdated: no viewport + old copyright year 2019 + HTTP
    const outdatedSignals = extractHtmlSignals(
      '<title>Kovai Knitwear</title><p>Copyright © 2019</p>',
      'http://kovaiknitwear.in/',
    );
    const outdated = classifyWebsiteCandidate({
      observation: makeOkObservation({
        https: false,
        finalUrl: 'http://kovaiknitwear.in/',
        tls: null,
      }),
      signals: outdatedSignals,
      ownership: strongOwnership,
      priorAttemptCount: 0,
      priorFirstFailureAt: null,
      nowIso: '2026-11-26T10:00:00.000Z',
      currentYear: 2026,
    });
    expect(outdated.classification).toBe('WEBSITE_POSSIBLY_OUTDATED');
    expect(outdated.outdatedSignals.length).toBeGreaterThanOrEqual(2);

    // Partial score 25..59 -> WEBSITE_FOUND_BUT_UNVERIFIED
    const partialOwnership = computeOwnershipScore({
      business: {
        displayName: 'Totally Different Name',
        nameNorm: 'totally different name',
        primaryPhoneE164: null,
        countryCode: 'IN',
        city: null,
        addressJson: '{}',
        osmEmailDomains: [],
      },
      candidateDomain: 'kovaiknitwear.in',
      sourceOrigin: 'osm_tag',
      isDenylisted: false,
      signals: goodSignals,
    });
    expect(partialOwnership.clampedScore).toBe(25);
    const unverified = classifyWebsiteCandidate({
      observation: makeOkObservation(),
      signals: goodSignals,
      ownership: partialOwnership,
      priorAttemptCount: 0,
      priorFirstFailureAt: null,
      nowIso: '2026-11-26T10:00:00.000Z',
    });
    expect(unverified.classification).toBe('WEBSITE_FOUND_BUT_UNVERIFIED');
  });

  it('enforces the two-attempt >= 6h rule before marking WEBSITE_INACCESSIBLE and protects against local offline errors', () => {
    const failedObs = makeOkObservation({
      status: 503,
      failureCategory: 'http_5xx',
      isTargetFailure: true,
    });
    const baseOwnership = computeOwnershipScore({
      business: {
        displayName: 'Test Biz',
        nameNorm: 'test biz',
        primaryPhoneE164: null,
        countryCode: 'IN',
        city: null,
        addressJson: '{}',
        osmEmailDomains: [],
      },
      candidateDomain: 'testbiz.in',
      sourceOrigin: 'osm_tag',
      isDenylisted: false,
      signals: null,
    });

    // Attempt 1 -> INSUFFICIENT_EVIDENCE with 6h recheck scheduled
    const first = classifyWebsiteCandidate({
      observation: failedObs,
      signals: null,
      ownership: baseOwnership,
      priorAttemptCount: 0,
      priorFirstFailureAt: null,
      nowIso: '2026-11-26T10:00:00.000Z',
    });
    expect(first.classification).toBe('INSUFFICIENT_EVIDENCE');
    expect(first.nextRecheckAt).toBe('2026-11-26T16:00:00.000Z');

    // Attempt 2 too early (only 2 hours later) -> still INSUFFICIENT_EVIDENCE
    const tooEarly = classifyWebsiteCandidate({
      observation: failedObs,
      signals: null,
      ownership: baseOwnership,
      priorAttemptCount: 1,
      priorFirstFailureAt: '2026-11-26T10:00:00.000Z',
      nowIso: '2026-11-26T12:00:00.000Z',
    });
    expect(tooEarly.classification).toBe('INSUFFICIENT_EVIDENCE');

    // Attempt 2 after >= 6 hours -> WEBSITE_INACCESSIBLE
    const secondAfter6h = classifyWebsiteCandidate({
      observation: failedObs,
      signals: null,
      ownership: baseOwnership,
      priorAttemptCount: 1,
      priorFirstFailureAt: '2026-11-26T10:00:00.000Z',
      nowIso: '2026-11-26T16:01:00.000Z',
    });
    expect(secondAfter6h.classification).toBe('WEBSITE_INACCESSIBLE');

    // Local offline never causes WEBSITE_INACCESSIBLE even on attempt 5
    const offline = classifyWebsiteCandidate({
      observation: makeOkObservation({
        status: null,
        failureCategory: 'local_network_offline',
        isTargetFailure: false,
      }),
      signals: null,
      ownership: baseOwnership,
      priorAttemptCount: 5,
      priorFirstFailureAt: '2026-11-25T10:00:00.000Z',
      nowIso: '2026-11-26T16:01:00.000Z',
    });
    expect(offline.classification).toBe('INSUFFICIENT_EVIDENCE');
  });

  it('enforces NO_WEBSITE_FOUND preconditions, UI phrasing, and candidate probe bounds', () => {
    expect(NO_WEBSITE_DISPLAY_TEXT).toBe('No website found in checked sources.');

    expect(
      resolveBusinessOverallWebsiteClass({
        hasNonDenylistedDiscoveryWebsiteTag: false,
        hasLinkedOfficialSiteFromSocial: false,
        hasHumanOverrideOfficialUrl: false,
        hasHumanMarkedNoWebsite: false,
        checkedWebsites: [],
      }),
    ).toBe('NO_WEBSITE_FOUND');

    // If OSM tag exists (unreachable 1st attempt), must be INSUFFICIENT_EVIDENCE, never NO_WEBSITE_FOUND
    expect(
      resolveBusinessOverallWebsiteClass({
        hasNonDenylistedDiscoveryWebsiteTag: true,
        hasLinkedOfficialSiteFromSocial: false,
        hasHumanOverrideOfficialUrl: false,
        hasHumanMarkedNoWebsite: false,
        checkedWebsites: [{ classification: 'INSUFFICIENT_EVIDENCE', ownershipScore: 25 }],
      }),
    ).toBe('INSUFFICIENT_EVIDENCE');

    // HTTP 403/429 WAF block or tls_error must NEVER collapse to NO_WEBSITE_FOUND
    expect(
      resolveBusinessOverallWebsiteClass({
        hasNonDenylistedDiscoveryWebsiteTag: false,
        hasLinkedOfficialSiteFromSocial: false,
        hasHumanOverrideOfficialUrl: false,
        hasHumanMarkedNoWebsite: false,
        checkedWebsites: [
          {
            classification: 'INSUFFICIENT_EVIDENCE',
            ownershipScore: 0,
            httpStatus: 403,
            failureCategory: 'http_4xx',
            sourceOrigin: 'discovery_raw',
          },
        ],
      }),
    ).toBe('INSUFFICIENT_EVIDENCE');

    // Strong web-search or CT candidate with INSUFFICIENT_EVIDENCE must NOT collapse to NO_WEBSITE_FOUND
    expect(
      resolveBusinessOverallWebsiteClass({
        hasNonDenylistedDiscoveryWebsiteTag: false,
        hasLinkedOfficialSiteFromSocial: false,
        hasHumanOverrideOfficialUrl: false,
        hasHumanMarkedNoWebsite: false,
        hasStrongDiscoveryCandidate: true,
        checkedWebsites: [
          {
            classification: 'INSUFFICIENT_EVIDENCE',
            ownershipScore: 0,
            sourceOrigin: 'ct_log',
            isStrongCandidate: true,
          },
        ],
      }),
    ).toBe('INSUFFICIENT_EVIDENCE');

    const probes = buildCandidateDomainProbes('Sri Murugan Garments Pvt Ltd', 'IN', 6);
    expect(probes.length).toBeLessThanOrEqual(6);
    expect(probes[0]?.domain).toMatch(/\.in$|\.co\.in$|\.com$/);
  });
});
