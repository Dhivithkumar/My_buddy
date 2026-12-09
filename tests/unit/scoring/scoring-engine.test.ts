import { describe, expect, it } from 'vitest';
import { computeDeterministicLeadScore } from '../../../src/core/scoring/engine';
import type { LeadScoreInput } from '../../../src/core/scoring/types';
import { getWeightsForVersion, WEIGHTS_V1 } from '../../../src/core/scoring/weights';
import type { WebsiteClassification } from '../../../src/core/webintel/types';

function makeBaseInput(overrides: Partial<LeadScoreInput> = {}): LeadScoreInput {
  return {
    business: {
      businessId: 'B_SCORE_1',
      categoryCode: 'dental',
      categoryIsActive: true,
      city: 'Sampletown',
      state: 'SampleState',
      countryCode: 'IN',
      lat: 11.0168,
      lon: 76.9558,
      addressJson: JSON.stringify({ street: 'Main Street', postcode: '641001' }),
      websiteClassification: 'NO_WEBSITE_FOUND',
      websiteHasCheckedFact: true,
      primarySourceCodes: ['osm_overpass'],
      ...overrides.business,
    },
    campaignId: overrides.campaignId !== undefined ? overrides.campaignId : 'CMP_1',
    campaignServiceIds: overrides.campaignServiceIds ?? ['SVC_1'],
    opportunities: overrides.opportunities ?? [
      { id: 'O1', code: 'dental_missing_site', title: 'Site', serviceId: 'SVC_1', confidence: 'high', inferred: false },
    ],
    contacts: overrides.contacts ?? [
      {
        id: 'C1',
        type: 'email',
        valueNorm: 'info@sample.in',
        verificationLevel: 'published_on_official_site',
        suppressed: false,
        sourceEvidenceId: 'E1',
      },
      {
        id: 'C2',
        type: 'phone',
        valueNorm: '+914222233445',
        verificationLevel: 'syntax_valid',
        suppressed: false,
        sourceEvidenceId: null,
      },
    ],
    targetAreas: overrides.targetAreas ?? [
      {
        queryKey: 'sampletown|samplestate|india',
        displayName: 'Sampletown',
        countryCode: 'IN',
        minLon: 76.9,
        minLat: 10.95,
        maxLon: 77.05,
        maxLat: 11.1,
      },
    ],
    weightsVersion: overrides.weightsVersion,
  };
}

describe('Phase 4 Deterministic Lead Scoring Engine (unit)', () => {
  it('computes perfect 100/100 and reconciles component sums with weights', () => {
    const res = computeDeterministicLeadScore(makeBaseInput());
    expect(res.weightsVersion).toBe('v1');
    expect(res.total).toBe(100);
    expect(res.displayedTotal).toBe(100);
    const sum = res.components.reduce((acc, c) => acc + c.contribution, 0);
    expect(Math.abs(sum - res.total)).toBeLessThan(1e-9);
    expect(res.components.map((c) => c.weight)).toEqual([25, 20, 20, 15, 10, 10]);
  });

  it('computes 0/100 floor cleanly when all signals are absent or unusable', () => {
    const zero = computeDeterministicLeadScore(
      makeBaseInput({
        business: {
          businessId: 'B0',
          categoryCode: null,
          categoryIsActive: false,
          city: null,
          state: null,
          countryCode: null,
          lat: null,
          lon: null,
          addressJson: '{}',
          websiteClassification: null,
          websiteHasCheckedFact: false,
          primarySourceCodes: ['csv_import'],
        },
        opportunities: [],
        contacts: [],
        targetAreas: [],
      }),
    );
    expect(zero.total).toBe(0);
    expect(zero.displayedTotal).toBe(0);
  });

  it.each<[WebsiteClassification, number]>([
    ['NO_WEBSITE_FOUND', 1.0],
    ['WEBSITE_POSSIBLY_OUTDATED', 0.9],
    ['WEBSITE_INACCESSIBLE', 0.7],
    ['WEBSITE_FOUND_BUT_UNVERIFIED', 0.4],
    ['CONFIRMED_OFFICIAL_WEBSITE', 0.2],
    ['INSUFFICIENT_EVIDENCE', 0.0],
  ])('maps website classification %s -> normalized %s (contribution %s/20)', (cls, expectedNorm) => {
    const res = computeDeterministicLeadScore(
      makeBaseInput({
        business: {
          ...makeBaseInput().business,
          websiteClassification: cls,
          websiteHasCheckedFact: true,
        },
      }),
    );
    const webComp = res.components.find((c) => c.key === 'website_opportunity')!;
    expect(webComp.normalizedValue).toBe(expectedNorm);
    expect(webComp.contribution).toBeCloseTo(expectedNorm * WEIGHTS_V1.websiteOpportunity, 6);
  });

  it('evaluates Service Fit best opportunity only (never summing) across all confidence levels', () => {
    const high = computeDeterministicLeadScore(
      makeBaseInput({
        opportunities: [
          { id: 'O1', code: 'r1', title: 'Low', serviceId: 'SVC_1', confidence: 'low', inferred: true },
          { id: 'O2', code: 'r2', title: 'High', serviceId: 'SVC_1', confidence: 'high', inferred: false },
          { id: 'O3', code: 'r3', title: 'Med', serviceId: 'SVC_1', confidence: 'med', inferred: false },
        ],
      }),
    );
    expect(high.components.find((c) => c.key === 'service_fit')?.contribution).toBe(25);

    const med = computeDeterministicLeadScore(
      makeBaseInput({
        opportunities: [
          { id: 'O1', code: 'r1', title: 'Low', serviceId: 'SVC_1', confidence: 'low', inferred: true },
          { id: 'O2', code: 'r2', title: 'Med', serviceId: 'SVC_1', confidence: 'med', inferred: false },
        ],
      }),
    );
    expect(med.components.find((c) => c.key === 'service_fit')?.contribution).toBe(15);

    const low = computeDeterministicLeadScore(
      makeBaseInput({
        opportunities: [
          { id: 'O1', code: 'r1', title: 'Low', serviceId: 'SVC_1', confidence: 'low', inferred: true },
        ],
      }),
    );
    expect(low.components.find((c) => c.key === 'service_fit')?.contribution).toBe(5);
  });

  it('enforces Contact Quality priority and blocks unverified/suppressed/invalid contacts', () => {
    const suppressedEmailOnly = computeDeterministicLeadScore(
      makeBaseInput({
        contacts: [
          {
            id: 'CE1',
            type: 'email',
            valueNorm: 'blocked@sample.in',
            verificationLevel: 'human_confirmed',
            suppressed: true,
            sourceEvidenceId: 'E1',
          },
          {
            id: 'CE2',
            type: 'email',
            valueNorm: 'syntax@sample.in',
            verificationLevel: 'syntax_valid',
            suppressed: false,
            sourceEvidenceId: null,
          },
          {
            id: 'CE3',
            type: 'email',
            valueNorm: 'mxonly@sample.in',
            verificationLevel: 'mx_present',
            suppressed: false,
            sourceEvidenceId: null,
          },
          {
            id: 'CE4',
            type: 'email',
            valueNorm: 'bounced@sample.in',
            verificationLevel: 'invalid',
            suppressed: false,
            sourceEvidenceId: 'E1',
          },
        ],
      }),
    );
    expect(suppressedEmailOnly.components.find((c) => c.key === 'contact_quality')?.contribution).toBe(0);

    const phoneOnly = computeDeterministicLeadScore(
      makeBaseInput({
        contacts: [
          {
            id: 'CP1',
            type: 'phone',
            valueNorm: '+914222233445',
            verificationLevel: 'syntax_valid',
            suppressed: false,
            sourceEvidenceId: null,
          },
        ],
      }),
    );
    expect(phoneOnly.components.find((c) => c.key === 'contact_quality')?.contribution).toBe(12);

    const socialOnly = computeDeterministicLeadScore(
      makeBaseInput({
        contacts: [
          {
            id: 'CS1',
            type: 'social',
            valueNorm: 'https://instagram.com/sample',
            verificationLevel: 'syntax_valid',
            suppressed: false,
            sourceEvidenceId: null,
          },
        ],
      }),
    );
    expect(socialOnly.components.find((c) => c.key === 'contact_quality')?.contribution).toBe(6);
  });

  it('evaluates Research Completeness, Legitimacy (including primary source), and Geographic Fit strictly', () => {
    // Unknown coordinates NEVER get 10/10 or 5/10 even if city matches!
    const unknownCoords = computeDeterministicLeadScore(
      makeBaseInput({
        business: {
          ...makeBaseInput().business,
          lat: null,
          lon: null,
        },
      }),
    );
    expect(unknownCoords.components.find((c) => c.key === 'geographic_fit')?.contribution).toBe(0);

    // Neighbouring area (~10 km outside bbox edge) -> 0.5 * 10 = 5
    const neighbouring = computeDeterministicLeadScore(
      makeBaseInput({
        business: {
          ...makeBaseInput().business,
          lat: 11.18,
          lon: 76.9558,
        },
      }),
    );
    expect(neighbouring.components.find((c) => c.key === 'geographic_fit')?.contribution).toBe(5);

    // Outside (> 25 km away) -> 0
    const outside = computeDeterministicLeadScore(
      makeBaseInput({
        business: {
          ...makeBaseInput().business,
          lat: 13.08,
          lon: 80.27,
        },
      }),
    );
    expect(outside.components.find((c) => c.key === 'geographic_fit')?.contribution).toBe(0);

    // Legitimacy fails cleanly without primary source or missing phone
    const directoryOnly = computeDeterministicLeadScore(
      makeBaseInput({
        business: {
          ...makeBaseInput().business,
          primarySourceCodes: ['csv_import'],
        },
      }),
    );
    expect(directoryOnly.components.find((c) => c.key === 'legitimacy')?.contribution).toBe(0);

    // Floating point precision & rounding on 1/4 completeness (3.75) + 0.6*25(15) + ...
    const partial = computeDeterministicLeadScore(
      makeBaseInput({
        business: {
          ...makeBaseInput().business,
          categoryCode: 'dental',
          categoryIsActive: true,
          addressJson: '{}',
          city: null,
          websiteClassification: 'INSUFFICIENT_EVIDENCE',
          websiteHasCheckedFact: false,
          lat: null,
          lon: null,
        },
        opportunities: [
          { id: 'O1', code: 'r1', title: 'Low', serviceId: 'SVC_1', confidence: 'low', inferred: true },
        ],
        contacts: [],
      }),
    );
    const compSum = partial.components.reduce((acc, c) => acc + c.contribution, 0);
    expect(partial.total).toBeCloseTo(compSum, 9);
    expect(partial.displayedTotal).toBe(Math.round(partial.total));
    expect(getWeightsForVersion('v1')).toEqual(WEIGHTS_V1);
    expect(() => getWeightsForVersion('v999')).toThrow(/Unsupported scoring weights version/i);
  });
});
