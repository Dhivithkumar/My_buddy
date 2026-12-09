import type { OpportunityConfidence } from '../opportunity/types';
import type { VerificationLevel, WebsiteClassification } from '../webintel/types';
import type { ScoringWeightsConfig } from './weights';

export type ScoreComponentKey =
  | 'service_fit'
  | 'website_opportunity'
  | 'contact_quality'
  | 'research_completeness'
  | 'legitimacy'
  | 'geographic_fit';

export interface ScoreComponentBreakdown {
  key: ScoreComponentKey;
  label: string;
  normalizedValue: number;
  weight: number;
  contribution: number;
  reason: string;
  supportingRef: string | null;
  missingInfo: string[];
}

export interface ScoringOpportunityInput {
  id: string;
  code: string;
  title: string;
  serviceId: string | null;
  confidence: OpportunityConfidence;
  inferred: boolean;
}

export interface ScoringContactInput {
  id: string;
  type: 'email' | 'phone' | 'whatsapp' | 'social' | 'contact_page';
  valueNorm: string;
  verificationLevel: VerificationLevel;
  suppressed: boolean;
  sourceEvidenceId: string | null;
}

export interface ScoringTargetAreaBbox {
  queryKey: string;
  displayName: string;
  countryCode: string | null;
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

export interface ScoringBusinessInput {
  businessId: string;
  categoryCode: string | null;
  categoryIsActive: boolean;
  city: string | null;
  state: string | null;
  countryCode: string | null;
  lat: number | null;
  lon: number | null;
  addressJson: string;
  websiteClassification: WebsiteClassification | null;
  websiteHasCheckedFact: boolean;
  primarySourceCodes: string[];
}

export interface LeadScoreInput {
  business: ScoringBusinessInput;
  campaignId: string | null;
  campaignServiceIds?: string[];
  opportunities: readonly ScoringOpportunityInput[];
  contacts: readonly ScoringContactInput[];
  targetAreas: readonly ScoringTargetAreaBbox[];
  weightsVersion?: string;
  weightsConfig?: ScoringWeightsConfig;
}

export interface LeadScoreResult {
  businessId: string;
  campaignId: string | null;
  total: number;
  displayedTotal: number;
  weightsVersion: string;
  components: ScoreComponentBreakdown[];
  inputFingerprint: string;
}
