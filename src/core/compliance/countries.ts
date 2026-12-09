import type {
  SharedContactType,
  SharedVerificationLevel,
  SharedWebsiteClassification,
  SharedWebsiteSourceOrigin,
} from '../../shared/types';

export type CountryPolicyTier = 'allow_default' | 'manual_approval' | 'excluded';
export type EntityLegalKind = 'company' | 'sole_trader' | 'unknown';

export interface CountryCompliancePolicy {
  allowDefault: string[];
  manualApproval: string[];
  excluded: string[];
  legalNoticeAcknowledgedAt: string | null;
}

export const EU_DEFAULT_EXCLUDED_CODES = [
  'AT',
  'BE',
  'BG',
  'HR',
  'CY',
  'CZ',
  'DK',
  'EE',
  'FI',
  'FR',
  'GR',
  'HU',
  'IE',
  'IT',
  'LV',
  'LT',
  'LU',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SK',
  'SI',
  'ES',
  'SE',
] as const;

export const DEFAULT_COUNTRY_COMPLIANCE_POLICY: CountryCompliancePolicy = {
  allowDefault: ['IN', 'US', 'GB', 'AU'],
  manualApproval: ['AE', 'SG', 'NZ', 'ZA'],
  excluded: ['CA', 'DE', ...EU_DEFAULT_EXCLUDED_CODES],
  legalNoticeAcknowledgedAt: null,
};

const PERSONAL_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.co.uk',
  'hotmail.com',
  'hotmail.co.uk',
  'outlook.com',
  'live.com',
  'msn.com',
  'aol.com',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
  'rediffmail.com',
]);

export const COUNTRY_ASSUMPTION_NOTES: Record<string, string> = {
  IN: 'Operational default only (not legal advice): confirm published B2B contact, sender identity, and DPDP Act/opt-out hygiene.',
  US: 'Operational default only (not legal advice): assumes commercial CAN-SPAM rules (valid physical address, honest subject, opt-out).',
  GB: 'Operational default for corporate subscribers only (PECR): sole traders/partnerships are blocked until human-verified company status.',
  AU: 'Operational default only (Spam Act 2003): requires conspicuously published official business contact + offer relevant to business role.',
  AE: 'Requires per-lead manual verification & local consent confirmation before outreach.',
  SG: 'Requires per-lead manual verification & PDPA / Spam Control review before outreach.',
  NZ: 'Requires per-lead manual verification under Unsolicited Electronic Messages Act before outreach.',
  ZA: 'Requires per-lead manual verification & POPIA Section 69 direct-marketing review before outreach.',
  CA: 'Excluded by default (CASL strict opt-in consent regime). Explicit audited policy override required.',
  DE: 'Excluded by default (UWG §7 strict prior consent regime). Explicit audited policy override required.',
  FR: 'Excluded by default for automated outreach (CNIL/ePrivacy rules). Discovery is allowed; verify legal basis before outreach.',
  ES: 'Excluded by default for automated outreach (LSSI/GDPR rules). Discovery is allowed; verify legal basis before outreach.',
  IT: 'Excluded by default for automated outreach (Garante/GDPR rules). Discovery is allowed; verify legal basis before outreach.',
  NL: 'Excluded by default for automated outreach (Telecommunicatiewet). Discovery is allowed; verify legal basis before outreach.',
  JP: 'Requires per-lead manual verification & Act on Regulation of Transmission of Specified Electronic Mail review before outreach.',
  BR: 'Requires per-lead manual verification & LGPD legal-basis review before outreach.',
  MX: 'Requires per-lead manual verification & LFPDPPP review before outreach.',
  CH: 'Requires per-lead manual verification & UCA / FADP review before outreach.',
};

export interface ComplianceEvaluationInput {
  countryCode: string | null | undefined;
  policy?: CountryCompliancePolicy;
  allowedCountries?: readonly string[];
  entityLegalKind?: EntityLegalKind;
  entityLegalVerifiedByHuman?: boolean;
  websiteClassification?: SharedWebsiteClassification | null;
  contactType?: SharedContactType | null;
  contactEmail?: string | null;
  contactSourceOrigin?: SharedWebsiteSourceOrigin | null;
  contactVerificationLevel?: SharedVerificationLevel | null;
  contactHasPublishedEvidence?: boolean;
  hasActiveServiceOpportunity?: boolean;
  hasManualCountryException?: boolean;
}

export interface ComplianceEvaluationResult {
  normalizedCountry: string | null;
  tier: CountryPolicyTier | 'unknown';
  eligibleForAutoSchedule: boolean;
  allowedToSend: boolean;
  requiresManualReview: boolean;
  blockedPersonalSocialEmail: boolean;
  reason: string | null;
  assumptionNotes: string[];
}

export function normalizeCountryCodeList(codes: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of codes) {
    const code = raw.trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && !seen.has(code)) {
      seen.add(code);
      out.push(code);
    }
  }
  return out;
}

export function normalizeCountryCompliancePolicy(
  input?: Partial<CountryCompliancePolicy> | null,
): CountryCompliancePolicy {
  const allowDefault = normalizeCountryCodeList(
    input?.allowDefault ?? DEFAULT_COUNTRY_COMPLIANCE_POLICY.allowDefault,
  );
  const allowSet = new Set(allowDefault);

  const manualApproval = normalizeCountryCodeList(
    input?.manualApproval ?? DEFAULT_COUNTRY_COMPLIANCE_POLICY.manualApproval,
  ).filter((c) => !allowSet.has(c));
  const manualSet = new Set(manualApproval);

  const excluded = normalizeCountryCodeList(
    input?.excluded ?? DEFAULT_COUNTRY_COMPLIANCE_POLICY.excluded,
  ).filter((c) => !allowSet.has(c) && !manualSet.has(c));

  return {
    allowDefault,
    manualApproval,
    excluded,
    legalNoticeAcknowledgedAt: input?.legalNoticeAcknowledgedAt ?? null,
  };
}

export function resolveCountryPolicyTier(
  countryCode: string | null | undefined,
  policyInput?: CountryCompliancePolicy,
): { normalizedCountry: string | null; tier: CountryPolicyTier | 'unknown' } {
  const normalizedCountry = countryCode ? countryCode.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(normalizedCountry)) {
    return { normalizedCountry: null, tier: 'unknown' };
  }

  const policy = normalizeCountryCompliancePolicy(policyInput);
  if (policy.allowDefault.includes(normalizedCountry)) {
    return { normalizedCountry, tier: 'allow_default' };
  }
  if (policy.excluded.includes(normalizedCountry)) {
    return { normalizedCountry, tier: 'excluded' };
  }
  return { normalizedCountry, tier: 'manual_approval' };
}

export function isPersonalSocialContact(input: {
  contactType?: SharedContactType | null;
  contactEmail?: string | null;
  contactSourceOrigin?: SharedWebsiteSourceOrigin | null;
  contactVerificationLevel?: SharedVerificationLevel | null;
}): { blocked: boolean; reason: string | null } {
  if (input.contactType === 'social' || input.contactSourceOrigin === 'social_link') {
    return {
      blocked: true,
      reason: 'Personal or social-profile contacts collected from social links cannot receive automated outreach.',
    };
  }

  if (input.contactEmail) {
    const atIndex = input.contactEmail.trim().toLowerCase().lastIndexOf('@');
    const domain = atIndex >= 0 ? input.contactEmail.trim().toLowerCase().slice(atIndex + 1) : '';
    const isFreeWebmail = PERSONAL_WEBMAIL_DOMAINS.has(domain);
    const isOfficiallyVerified =
      input.contactVerificationLevel === 'published_on_official_site' ||
      input.contactVerificationLevel === 'human_confirmed';
    if (isFreeWebmail && !isOfficiallyVerified) {
      return {
        blocked: true,
        reason: `Personal webmail address (@${domain}) without published official-website or human confirmation is excluded from outreach.`,
      };
    }
  }

  return { blocked: false, reason: null };
}

/**
 * Evaluates whether a country is eligible for public business discovery/prospecting.
 * Discovery is allowed for any valid ISO-3166-1 alpha-2 country code regardless of
 * outreach sending tier (outreach compliance is enforced separately before sending).
 */
export function evaluateCountryDiscoveryEligibility(
  countryCode: string | null | undefined,
): {
  normalizedCountry: string | null;
  allowedForDiscovery: boolean;
  reason: string | null;
} {
  const normalizedCountry = countryCode ? countryCode.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(normalizedCountry)) {
    return {
      normalizedCountry: null,
      allowedForDiscovery: false,
      reason: 'A valid 2-letter ISO country code is required for discovery.',
    };
  }
  return {
    normalizedCountry,
    allowedForDiscovery: true,
    reason: null,
  };
}

/**
 * Evaluates Blueprint Phase 6b country compliance & contact protections.
 * Always treats defaults as operational rules, never automated legal advice.
 */
export function evaluateCountryAndContactCompliance(
  input: ComplianceEvaluationInput,
): ComplianceEvaluationResult {
  const policy = normalizeCountryCompliancePolicy(input.policy);
  const { normalizedCountry, tier } = resolveCountryPolicyTier(input.countryCode, policy);
  const assumptionNotes: string[] = [];

  if (normalizedCountry && COUNTRY_ASSUMPTION_NOTES[normalizedCountry]) {
    assumptionNotes.push(COUNTRY_ASSUMPTION_NOTES[normalizedCountry]);
  } else if (tier === 'excluded') {
    assumptionNotes.push('Excluded by default (strict consent regime). Verify legal basis before enabling.');
  }

  const socialCheck = isPersonalSocialContact({
    contactType: input.contactType,
    contactEmail: input.contactEmail,
    contactSourceOrigin: input.contactSourceOrigin,
    contactVerificationLevel: input.contactVerificationLevel,
  });
  if (socialCheck.blocked) {
    return {
      normalizedCountry,
      tier,
      eligibleForAutoSchedule: false,
      allowedToSend: false,
      requiresManualReview: false,
      blockedPersonalSocialEmail: true,
      reason: socialCheck.reason,
      assumptionNotes,
    };
  }

  if (!normalizedCountry || tier === 'unknown') {
    return {
      normalizedCountry: null,
      tier: 'unknown',
      eligibleForAutoSchedule: false,
      allowedToSend: false,
      requiresManualReview: true,
      blockedPersonalSocialEmail: false,
      reason: 'Business country is unknown; automated scheduling and outreach are blocked until country is verified.',
      assumptionNotes,
    };
  }

  if (tier === 'excluded') {
    return {
      normalizedCountry,
      tier,
      eligibleForAutoSchedule: false,
      allowedToSend: false,
      requiresManualReview: false,
      blockedPersonalSocialEmail: false,
      reason: `Country "${normalizedCountry}" is excluded by default compliance policy.`,
      assumptionNotes,
    };
  }

  if (input.allowedCountries) {
    const normalizedAllowlist = normalizeCountryCodeList(input.allowedCountries);
    if (
      normalizedAllowlist.length > 0 &&
      !normalizedAllowlist.includes(normalizedCountry) &&
      !input.hasManualCountryException
    ) {
      return {
        normalizedCountry,
        tier,
        eligibleForAutoSchedule: false,
        allowedToSend: false,
        requiresManualReview: tier === 'manual_approval',
        blockedPersonalSocialEmail: false,
        reason: `Country "${normalizedCountry}" is outside your allowed outreach countries (${normalizedAllowlist.join(', ')}).`,
        assumptionNotes,
      };
    }
  }

  if (tier === 'manual_approval') {
    if (input.hasManualCountryException) {
      return {
        normalizedCountry,
        tier,
        eligibleForAutoSchedule: false,
        allowedToSend: true,
        requiresManualReview: false,
        blockedPersonalSocialEmail: false,
        reason: null,
        assumptionNotes,
      };
    }
    return {
      normalizedCountry,
      tier,
      eligibleForAutoSchedule: false,
      allowedToSend: false,
      requiresManualReview: true,
      blockedPersonalSocialEmail: false,
      reason: `Country "${normalizedCountry}" requires an explicit persisted manual lead approval before scheduling or sending.`,
      assumptionNotes,
    };
  }

  // GB: block ALL UK businesses until corporate status is explicitly human-verified (Decision 3)
  if (normalizedCountry === 'GB') {
    const isVerifiedCompany =
      input.entityLegalVerifiedByHuman === true && input.entityLegalKind === 'company';
    if (!isVerifiedCompany) {
      const reason =
        input.entityLegalKind === 'sole_trader'
          ? 'UK business is classified as a sole trader and is ineligible for corporate outreach.'
          : 'UK business corporate status has not been explicitly verified by a human; held in manual review.';
      return {
        normalizedCountry,
        tier,
        eligibleForAutoSchedule: false,
        allowedToSend: false,
        requiresManualReview: true,
        blockedPersonalSocialEmail: false,
        reason,
        assumptionNotes,
      };
    }
  }

  // AU: requires published official business email + offer relevance (opportunity)
  if (normalizedCountry === 'AU') {
    const isPublishedOfficial =
      (input.contactVerificationLevel === 'published_on_official_site' ||
        input.contactVerificationLevel === 'human_confirmed') &&
      Boolean(input.contactHasPublishedEvidence);
    const hasOfficialSite =
      !input.websiteClassification ||
      input.websiteClassification === 'CONFIRMED_OFFICIAL_WEBSITE';
    if (!isPublishedOfficial || !hasOfficialSite) {
      return {
        normalizedCountry,
        tier,
        eligibleForAutoSchedule: false,
        allowedToSend: false,
        requiresManualReview: true,
        blockedPersonalSocialEmail: false,
        reason:
          'Australia policy requires a conspicuously published official business contact address verified with site evidence.',
        assumptionNotes,
      };
    }
    if (input.hasActiveServiceOpportunity === false) {
      return {
        normalizedCountry,
        tier,
        eligibleForAutoSchedule: false,
        allowedToSend: false,
        requiresManualReview: true,
        blockedPersonalSocialEmail: false,
        reason:
          'Australia policy requires an active matched opportunity linking the offer to the recipient business role.',
        assumptionNotes,
      };
    }
  }

  return {
    normalizedCountry,
    tier,
    eligibleForAutoSchedule: true,
    allowedToSend: true,
    requiresManualReview: false,
    blockedPersonalSocialEmail: false,
    reason: null,
    assumptionNotes,
  };
}

export function buildCountryPolicyAuditDiff(
  before: CountryCompliancePolicy,
  after: CountryCompliancePolicy,
): {
  changed: boolean;
  addedAllow: string[];
  removedAllow: string[];
  addedManual: string[];
  removedManual: string[];
  addedExcluded: string[];
  removedExcluded: string[];
} {
  const diffList = (prev: readonly string[], next: readonly string[]) => {
    const prevSet = new Set(prev);
    const nextSet = new Set(next);
    return {
      added: next.filter((c) => !prevSet.has(c)),
      removed: prev.filter((c) => !nextSet.has(c)),
    };
  };

  const allow = diffList(before.allowDefault, after.allowDefault);
  const manual = diffList(before.manualApproval, after.manualApproval);
  const excluded = diffList(before.excluded, after.excluded);

  return {
    changed:
      allow.added.length > 0 ||
      allow.removed.length > 0 ||
      manual.added.length > 0 ||
      manual.removed.length > 0 ||
      excluded.added.length > 0 ||
      excluded.removed.length > 0,
    addedAllow: allow.added,
    removedAllow: allow.removed,
    addedManual: manual.added,
    removedManual: manual.removed,
    addedExcluded: excluded.added,
    removedExcluded: excluded.removed,
  };
}
