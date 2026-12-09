import { computeDeterministicFingerprint } from '../opportunity/validation';
import {
  scoreContactQuality,
  scoreGeographicFit,
  scoreLegitimacy,
  scoreResearchCompleteness,
  scoreServiceFit,
  scoreWebsiteOpportunity,
} from './components';
import type { LeadScoreInput, LeadScoreResult } from './types';
import {
  CURRENT_WEIGHTS_VERSION,
  getWeightsForVersion,
  validateWeightsConfig,
} from './weights';

/**
 * Computes an explainable deterministic 0-100 ranking score using versioned weights.
 * Preserves floating-point precision in component sums and rounds only the displayed total.
 */
export function computeDeterministicLeadScore(input: LeadScoreInput): LeadScoreResult {
  const weights = input.weightsConfig ?? getWeightsForVersion(input.weightsVersion ?? CURRENT_WEIGHTS_VERSION);
  const weightsVersion = weights.version;
  validateWeightsConfig(weights);

  const serviceFit = scoreServiceFit(input, weights);
  const websiteOpportunity = scoreWebsiteOpportunity(input, weights);
  const contactQuality = scoreContactQuality(input, weights);
  const researchCompleteness = scoreResearchCompleteness(input, contactQuality, weights);
  const legitimacy = scoreLegitimacy(input, weights);
  const geographicFit = scoreGeographicFit(input, weights);

  const components = [
    serviceFit,
    websiteOpportunity,
    contactQuality,
    researchCompleteness,
    legitimacy,
    geographicFit,
  ];

  const rawSum = components.reduce((acc, c) => acc + c.contribution, 0);
  const boundedTotal = Math.max(0, Math.min(100, rawSum));
  const displayedTotal = Math.round(boundedTotal);

  const inputFingerprint = computeDeterministicFingerprint({
    weightsVersion,
    campaignId: input.campaignId,
    campaignServiceIds: (input.campaignServiceIds ?? []).slice().sort(),
    business: {
      businessId: input.business.businessId,
      categoryCode: input.business.categoryCode,
      categoryIsActive: input.business.categoryIsActive,
      city: input.business.city,
      state: input.business.state,
      countryCode: input.business.countryCode,
      lat: input.business.lat,
      lon: input.business.lon,
      addressJson: input.business.addressJson,
      websiteClassification: input.business.websiteClassification,
      websiteHasCheckedFact: input.business.websiteHasCheckedFact,
      primarySourceCodes: [...input.business.primarySourceCodes].sort(),
    },
    opportunities: input.opportunities
      .map((o) => `${o.id}:${o.confidence}:${o.serviceId ?? ''}:${o.inferred}`)
      .sort(),
    contacts: input.contacts
      .map((c) => `${c.id}:${c.type}:${c.verificationLevel}:${c.suppressed}:${c.sourceEvidenceId ?? ''}`)
      .sort(),
    targetAreas: input.targetAreas.map((t) => `${t.queryKey}:${t.minLon},${t.minLat},${t.maxLon},${t.maxLat}`).sort(),
  });

  return {
    businessId: input.business.businessId,
    campaignId: input.campaignId,
    total: boundedTotal,
    displayedTotal,
    weightsVersion,
    components,
    inputFingerprint,
  };
}
