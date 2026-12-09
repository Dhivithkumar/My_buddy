import type { WebsiteClassification } from '../webintel/types';

export type OpportunityConfidence = 'low' | 'med' | 'high';

export interface MissingInfoItem {
  field: string;
  label: string;
  reason: string;
  category: 'fact_missing' | 'website_unconfirmed' | 'contact_missing' | 'address_incomplete';
}

export interface PlaybookFactCondition {
  key: string;
  op: 'equals' | 'not_equals' | 'gte' | 'lte' | 'exists';
  value?: string | number | boolean | null;
  independentGroup?: string;
}

export interface PlaybookRequiredFactSpec {
  factKey: string;
  label: string;
  independentGroup: string;
}

export interface PlaybookMissingInfoSpec {
  field: string;
  label: string;
  checkType: 'fact_missing' | 'website_unconfirmed' | 'contact_missing' | 'address_incomplete';
}

export interface PlaybookMatchingConditions {
  websiteClasses?: WebsiteClassification[];
  factConditions?: PlaybookFactCondition[];
  allowCategoryOnlyInference?: boolean;
}

export interface OpportunityFactInput {
  id: string;
  key: string;
  valueJson: string;
  status: 'observed' | 'verified' | 'superseded' | 'rejected';
  evidenceIds: string[];
  confirmedBy: 'rule' | 'human';
  sourceRank: number;
  hasConflict: boolean;
  createdAt: string;
}

export interface OpportunityEvidenceInput {
  id: string;
  kind: string;
  url: string | null;
  observedAt: string;
}

export interface OpportunityBusinessInput {
  businessId: string;
  displayName: string;
  categoryCode: string;
  city: string | null;
  state: string | null;
  countryCode: string | null;
  addressJson: string;
  websiteClassification: WebsiteClassification | null;
  usableContactCount: number;
  hasOfficialWebsiteVerified: boolean;
}

export interface OpportunityCandidateResult {
  code: string;
  title: string;
  problemText: string;
  serviceId: string | null;
  serviceCode: string | null;
  evidenceFactIds: string[];
  evidenceIds: string[];
  inferred: boolean;
  confidence: OpportunityConfidence;
  confidenceReason: string;
  missingInfo: MissingInfoItem[];
  angle: string;
  playbookCategory: string;
  playbookVersion: number;
  inputFingerprint: string;
}
