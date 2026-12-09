import type { SharedCrmStage, SharedOpportunityConfidence, SharedVerificationLevel, SharedWebsiteClassification } from '../../shared/types';

export interface ExportProspectRow {
  businessId: string;
  displayName: string;
  categoryCode: string;
  city: string | null;
  state: string | null;
  countryCode: string | null;
  crmStage: SharedCrmStage;
  lostReason: string | null;
  websiteUrl: string | null;
  websiteClassification: SharedWebsiteClassification | null;
  bestContactValue: string | null;
  bestContactType: string | null;
  bestContactVerification: SharedVerificationLevel | null;
  topOpportunityTitle: string | null;
  topOpportunityConfidence: SharedOpportunityConfidence | null;
  scoreDisplayed: number | null;
  scoreWeightsVersion: string | null;
  scoreSummaryReason: string | null;
  sourcesAttribution: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExportContactRow {
  businessId: string;
  businessName: string;
  contactType: string;
  value: string;
  verificationLevel: SharedVerificationLevel;
  isPrimary: boolean;
  suppressed: boolean;
  sourceEvidenceId: string | null;
  sourceEvidenceUrl: string | null;
  sourceEvidenceKind: string | null;
}

export interface ExportScoreComponentRow {
  businessId: string;
  businessName: string;
  totalDisplayedScore: number;
  weightsVersion: string;
  dimensionKey: string;
  dimensionLabel: string;
  normalizedValue: number;
  weight: number;
  contribution: number;
  reason: string;
  supportingRef: string | null;
}

export interface ExportActivityRow {
  businessId: string;
  businessName: string;
  actorType: string;
  type: string;
  title: string;
  body: string | null;
  createdAt: string;
}
