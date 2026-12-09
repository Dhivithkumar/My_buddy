export const CURRENT_WEIGHTS_VERSION = 'v1';

export type InsufficientEvidencePolicy = 'zero' | 'minimal_0_1';

export interface ScoringWeightsConfig {
  version: string;
  serviceFit: number;
  websiteOpportunity: number;
  contactQuality: number;
  researchCompleteness: number;
  legitimacy: number;
  geographicFit: number;
  insufficientEvidenceNormalizedValue: number;
}

/**
 * Authoritative Blueprint v2 Phase 4 weights (sum = 100).
 * Approved INSUFFICIENT_EVIDENCE website mapping: 0.0 (strict zero until resolved).
 */
export const WEIGHTS_V1: ScoringWeightsConfig = {
  version: 'v1',
  serviceFit: 25,
  websiteOpportunity: 20,
  contactQuality: 20,
  researchCompleteness: 15,
  legitimacy: 10,
  geographicFit: 10,
  insufficientEvidenceNormalizedValue: 0.0,
};

export function validateWeightsConfig(weights: ScoringWeightsConfig): void {
  const dimensionWeights = [
    weights.serviceFit,
    weights.websiteOpportunity,
    weights.contactQuality,
    weights.researchCompleteness,
    weights.legitimacy,
    weights.geographicFit,
  ];
  for (const w of dimensionWeights) {
    if (!Number.isFinite(w) || w < 0 || w > 100) {
      throw new Error(`Each scoring weight must be a finite number in [0, 100] (received ${w})`);
    }
  }

  if (
    !Number.isFinite(weights.insufficientEvidenceNormalizedValue) ||
    weights.insufficientEvidenceNormalizedValue < 0 ||
    weights.insufficientEvidenceNormalizedValue > 1
  ) {
    throw new Error(
      `insufficientEvidenceNormalizedValue (${weights.insufficientEvidenceNormalizedValue}) must be a finite number in [0, 1]`,
    );
  }

  const sum = dimensionWeights.reduce((acc, w) => acc + w, 0);
  if (!Number.isFinite(sum) || Math.abs(sum - 100) > 1e-9) {
    throw new Error(`Scoring weights sum (${sum}) must equal 100`);
  }
}

export function getWeightsForVersion(version: string): ScoringWeightsConfig {
  if (version === 'v1') {
    return WEIGHTS_V1;
  }
  throw new Error(`Unsupported scoring weights version: ${version}`);
}
