import { describe, expect, it } from 'vitest';
import {
  analyzeLearningOpportunities,
  computeDeterministicLeadScore,
  LEARNING_MAX_WEIGHT_STEP,
  LEARNING_MIN_SUBGROUP_SAMPLE,
  LEARNING_MIN_TOTAL_SENDS,
  type LearningSendObservation,
  type LeadScoreInput,
  validateWeightsConfig,
  WEIGHTS_V1,
} from '../../../src/core/scoring';

function makeObs(
  idx: number,
  overrides: Partial<LearningSendObservation> = {},
): LearningSendObservation {
  return {
    messageId: `msg-${idx}`,
    businessId: `biz-${idx}`,
    categoryCode: idx % 2 === 0 ? 'dental_clinic' : 'bakery',
    outreachAngle: idx % 2 === 0 ? 'booking_gap' : 'mobile_speed',
    replied: false,
    positiveReply: false,
    componentNormalizedValues: {
      serviceFit: 0.5,
      websiteOpportunity: 0.5,
      contactQuality: 0.5,
      researchCompleteness: 0.5,
      legitimacy: 0.5,
      geographicFit: 0.5,
    },
    ...overrides,
  };
}

describe('Phase 8 explainable learning engine', () => {
  it('enforces >= 100 confirmed sends gate before generating any weight suggestions', () => {
    const belowThreshold = Array.from({ length: LEARNING_MIN_TOTAL_SENDS - 1 }, (_, i) =>
      makeObs(i, {
        replied: i % 3 === 0,
        positiveReply: i % 3 === 0,
      }),
    );

    const result = analyzeLearningOpportunities({
      observations: belowThreshold,
      currentWeights: WEIGHTS_V1,
      nextVersionName: 'v2',
    });

    expect(result.ready).toBe(false);
    expect(result.totalSends).toBe(99);
    expect(result.requiredSends).toBe(LEARNING_MIN_TOTAL_SENDS);
    expect(result.suggestions).toEqual([]);
    expect(result.statusMessage).toMatch(/100/);
  });

  it('produces bounded +-5 explainable suggestions summing to 100 with uncertainty warnings once >= 100 sends & subgroup sample >= 20 exist', () => {
    const observations: LearningSendObservation[] = [];

    // 35 high-contactQuality positive replies
    for (let i = 0; i < 35; i++) {
      observations.push(
        makeObs(i, {
          categoryCode: 'dental_clinic',
          outreachAngle: 'missing_online_booking',
          replied: true,
          positiveReply: true,
          componentNormalizedValues: {
            serviceFit: 0.85,
            websiteOpportunity: 0.7,
            contactQuality: 0.95,
            researchCompleteness: 0.75,
            legitimacy: 0.85,
            geographicFit: 0.8,
          },
        }),
      );
    }

    // 70 non-replied prospects with weaker contactQuality & websiteOpportunity
    for (let i = 35; i < 105; i++) {
      observations.push(
        makeObs(i, {
          categoryCode: 'bakery',
          outreachAngle: 'slow_site',
          replied: false,
          positiveReply: false,
          componentNormalizedValues: {
            serviceFit: 0.45,
            websiteOpportunity: 0.45,
            contactQuality: 0.25,
            researchCompleteness: 0.5,
            legitimacy: 0.75,
            geographicFit: 0.8,
          },
        }),
      );
    }

    const result = analyzeLearningOpportunities({
      observations,
      currentWeights: WEIGHTS_V1,
      nextVersionName: 'v2',
    });

    expect(result.ready).toBe(true);
    expect(result.totalSends).toBe(105);
    expect(result.suggestions.length).toBeGreaterThan(0);

    for (const s of result.suggestions) {
      expect(s.sampleSize).toBeGreaterThanOrEqual(LEARNING_MIN_SUBGROUP_SAMPLE);
      expect(Math.abs(s.suggestedWeight - s.currentWeight)).toBeLessThanOrEqual(
        LEARNING_MAX_WEIGHT_STEP,
      );
      expect(() => validateWeightsConfig(s.proposedWeights)).not.toThrow();
      expect(s.uncertaintyText).toMatch(/do not prove causation/i);
      expect(s.reasonText.length).toBeGreaterThan(20);
    }

    const dentalSegment = result.byCategory.find((c) => c.key === 'dental_clinic');
    expect(dentalSegment?.sufficientSample).toBe(true);
    expect(dentalSegment?.positiveReplies).toBe(35);
  });

  it('preserves v1 score reproducibility when a newer weightsConfig is passed alongside explicit historical WEIGHTS_V1', () => {
    const baseInput: LeadScoreInput = {
      campaignId: 'camp-1',
      campaignServiceIds: ['svc-1'],
      business: {
        businessId: 'biz-1',
        categoryCode: 'dental_clinic',
        categoryIsActive: true,
        city: 'Austin',
        state: 'TX',
        countryCode: 'US',
        lat: 30.267,
        lon: -97.743,
        addressJson: '{"line1":"100 Main St","postcode":"78701"}',
        websiteClassification: 'WEBSITE_POSSIBLY_OUTDATED',
        websiteHasCheckedFact: true,
        primarySourceCodes: ['overture', 'osm'],
      },
      opportunities: [
        {
          id: 'opp-1',
          code: 'missing_online_booking',
          title: 'Add online booking',
          serviceId: 'svc-1',
          confidence: 'high',
          inferred: false,
        },
      ],
      contacts: [
        {
          id: 'cp-1',
          type: 'email',
          valueNorm: 'hello@austindental.example',
          verificationLevel: 'published_on_official_site',
          suppressed: false,
          sourceEvidenceId: 'ev-1',
        },
      ],
      targetAreas: [
        {
          queryKey: 'austin',
          displayName: 'Austin, TX',
          countryCode: 'US',
          minLon: -98.0,
          minLat: 30.0,
          maxLon: -97.5,
          maxLat: 30.5,
        },
      ],
    };

    const scoreV1First = computeDeterministicLeadScore({
      ...baseInput,
      weightsVersion: 'v1',
      weightsConfig: WEIGHTS_V1,
    });

    const modifiedV2 = {
      ...WEIGHTS_V1,
      version: 'v2',
      contactQuality: WEIGHTS_V1.contactQuality + 5,
      geographicFit: WEIGHTS_V1.geographicFit - 5,
    };

    const scoreV2 = computeDeterministicLeadScore({
      ...baseInput,
      weightsConfig: modifiedV2,
    });

    const scoreV1Again = computeDeterministicLeadScore({
      ...baseInput,
      weightsVersion: 'v1',
      weightsConfig: WEIGHTS_V1,
    });

    expect(scoreV1First.weightsVersion).toBe('v1');
    expect(scoreV2.weightsVersion).toBe('v2');
    expect(scoreV1Again.total).toBe(scoreV1First.total);
    expect(scoreV1Again.inputFingerprint).toBe(scoreV1First.inputFingerprint);
  });
});
