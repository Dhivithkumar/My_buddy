import type {
  DraftClaimRecord,
  DraftLintIssue,
  DraftLintResult,
  DraftRecord,
  OutboundMessageRecord,
  OutreachLimitsDto,
  SharedContactType,
  SharedDraftStatus,
  SharedSuppressionReason,
  SharedVerificationLevel,
  SharedWebsiteClassification,
  SharedWebsiteSourceOrigin,
  SuppressionRecord,
} from '../../shared/types';
import type { CountryCompliancePolicy, EntityLegalKind } from '../compliance/countries';

export type {
  DraftClaimRecord,
  DraftLintIssue,
  DraftLintResult,
  DraftRecord,
  OutboundMessageRecord,
  OutreachLimitsDto,
  SharedDraftStatus,
  SharedSuppressionReason,
  SuppressionRecord,
};

export interface EligibleFactLookupItem {
  id: string;
  key: string;
  valueJson: string;
  status: 'observed' | 'verified' | 'superseded' | 'rejected';
  evidenceIdsJson: string;
  sourceRank: number;
  hasConflict: boolean;
  createdAt: string;
}

export interface ClaimValidationCandidate {
  id: string;
  slot?: string;
  claimText: string;
  factId: string;
  humanApproved: boolean;
  rejected?: boolean;
}

export interface ClaimValidationOutcome {
  valid: boolean;
  allClaimsHumanApproved: boolean;
  requiresHumanReview: boolean;
  blockers: string[];
  warnings: string[];
  claimStatuses: Array<{
    claimId: string;
    factId: string;
    factStatus: string | null;
    reviewBadge: '[Human Verified]' | '[Observed — Review Needed]' | '[Blocked]';
    valid: boolean;
    humanApproved: boolean;
    reason: string | null;
  }>;
}

export interface CountryPolicyResult {
  allowed: boolean;
  normalizedCountry: string | null;
  reason: string | null;
}

export interface SuppressionCheckTarget {
  email?: string | null;
  domain?: string | null;
  phone?: string | null;
  businessDoNotContact?: boolean;
}

export interface SuppressionMatchResult {
  suppressed: boolean;
  matchedRecordId: string | null;
  matchedField: 'do_not_contact' | 'email' | 'domain' | 'phone' | null;
  matchedValue: string | null;
  reason: SharedSuppressionReason | null;
  message: string | null;
}

export interface SendGuardEvaluationInput {
  draft: {
    id: string;
    businessId: string;
    toEmail: string | null;
    subject: string;
    bodyText: string;
    bodyHtml: string;
    status: SharedDraftStatus;
    contentHash: string;
  };
  confirmTicket: {
    draftId: string;
    contentHash: string;
    expiresAt: string;
  } | null;
  submittedConfirmToken: string;
  expectedConfirmToken: string | null;
  scheduledAuthorization?: {
    id: string;
    approvedContentHash: string;
    authorizedContactPointId: string | null;
    authorizedToEmail: string;
    authorizedCountryCode: string;
    authorizedCountryPolicyTier: string;
    authorizedTimezone: string | null;
    authorizedLegalVerified: boolean;
    userConfirmedAt: string;
    recipientTimezone: string | null;
    timezoneConfidence: 'high' | 'unknown';
    windowStartUtc: string | null;
    windowEndUtc: string | null;
  } | null;
  gmailConnected: boolean;
  gmailScopes: string[];
  businessCountryCode: string | null;
  businessDoNotContact: boolean;
  entityLegalKind?: EntityLegalKind;
  entityLegalVerifiedByHuman?: boolean;
  websiteDomain: string | null;
  websiteClassification?: SharedWebsiteClassification | null;
  businessPhone: string | null;
  contactPointId?: string | null;
  contactType?: SharedContactType | null;
  contactSourceOrigin?: SharedWebsiteSourceOrigin | null;
  contactVerificationLevel: SharedVerificationLevel | null;
  contactHasPublishedEvidence: boolean;
  hasActiveServiceOpportunity?: boolean;
  hasManualCountryException?: boolean;
  countryCompliancePolicy?: CountryCompliancePolicy;
  suppressions: readonly SuppressionRecord[];
  claims: readonly ClaimValidationCandidate[];
  facts: readonly EligibleFactLookupItem[];
  limits: OutreachLimitsDto;
  lastBusinessContactedAtIso: string | null;
  acknowledgeRecentContact: boolean;
  profile: {
    yourName: string;
    businessName: string;
    physicalAddress: string;
    email: string;
  };
  nowIso: string;
}

export interface SendGuardEvaluationResult {
  allowed: boolean;
  blockers: string[];
  warnings: string[];
  normalizedToEmail: string | null;
  normalizedDomain: string | null;
}
