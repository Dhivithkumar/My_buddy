import type { DnsObservation, VerificationLevel } from '../webintel/types';

export interface EmailVerificationInput {
  dns: DnsObservation | null;
  publishedOnOfficialSite: boolean;
  hasOfficialEvidenceId: boolean;
  existingLevel?: VerificationLevel | null;
}

const LEVEL_RANK: Record<VerificationLevel, number> = {
  invalid: 0,
  syntax_valid: 1,
  domain_exists: 2,
  mx_present: 3,
  published_on_official_site: 4,
  human_confirmed: 5,
};

/**
 * Resolves the verification level of a syntax-valid email address per Blueprint Section H.
 * Unknown mailbox existence is enforced separately in UI presentation.
 */
export function resolveEmailVerificationLevel(input: EmailVerificationInput): VerificationLevel {
  if (input.existingLevel === 'human_confirmed') {
    return 'human_confirmed';
  }
  if (input.existingLevel === 'invalid') {
    return 'invalid';
  }

  const { dns, publishedOnOfficialSite, hasOfficialEvidenceId } = input;

  if (dns && dns.checked) {
    if (dns.errorCode === 'ENOTFOUND' || dns.errorCode === 'NXDOMAIN' || dns.hasNullMx) {
      return 'invalid';
    }

    // Domain resolved cleanly without DNS timeout and lacks any MX records -> invalid
    if (dns.hasAddressRecords && !dns.hasValidMx && !dns.errorCode) {
      return 'invalid';
    }

    if (publishedOnOfficialSite && hasOfficialEvidenceId && dns.hasValidMx) {
      return 'published_on_official_site';
    }

    if (dns.hasValidMx) {
      return publishedOnOfficialSite && hasOfficialEvidenceId
        ? 'published_on_official_site'
        : 'mx_present';
    }

    if (dns.hasAddressRecords) {
      return 'domain_exists';
    }
  }

  if (publishedOnOfficialSite && hasOfficialEvidenceId) {
    return 'published_on_official_site';
  }

  return 'syntax_valid';
}

export function pickHigherVerificationLevel(
  a: VerificationLevel,
  b: VerificationLevel,
): VerificationLevel {
  if (a === 'invalid' || b === 'invalid') {
    if (a === 'human_confirmed') return 'human_confirmed';
    if (b === 'human_confirmed') return 'human_confirmed';
    return 'invalid';
  }
  return LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b;
}

/**
 * Returns true ONLY when the contact level meets the strict Blueprint bar for
 * displaying a "Verified" badge in the UI.
 */
export function isContactVerifiedForUi(level: VerificationLevel): boolean {
  return level === 'published_on_official_site' || level === 'human_confirmed';
}

export function isContactSendable(
  level: VerificationLevel,
  hasPublishedEvidence = false,
): boolean {
  if (level === 'human_confirmed' || level === 'published_on_official_site') {
    return true;
  }
  if (level === 'mx_present' && hasPublishedEvidence) {
    return true;
  }
  return false;
}
