import type { DnsObservation, VerificationLevel } from '../webintel/types';
import { isDisposableEmailDomain } from './normalize';

export type EmailQuality = 'direct' | 'role' | 'disposable';

const ROLE_EMAIL_PREFIXES = new Set([
  'info',
  'contact',
  'hello',
  'hi',
  'support',
  'help',
  'sales',
  'marketing',
  'admin',
  'administrator',
  'office',
  'team',
  'enquiry',
  'enquiries',
  'inquiry',
  'inquiries',
  'billing',
  'accounts',
  'finance',
  'hr',
  'jobs',
  'careers',
  'press',
  'media',
  'legal',
  'privacy',
  'security',
  'abuse',
  'postmaster',
  'webmaster',
  'hostmaster',
  'noreply',
  'no-reply',
  'do-not-reply',
  'donotreply',
  'mail',
  'desk',
  'service',
  'services',
  'orders',
  'bookings',
  'booking',
  'reservations',
  'feedback',
  'newsletter',
  'general',
  'reception',
  'frontdesk',
]);

/**
 * Classifies a normalized email address into 'disposable', 'role', or 'direct'
 * to help users gauge outreach quality.
 */
export function classifyEmailQuality(emailNorm: string | null | undefined): EmailQuality {
  const clean = (emailNorm ?? '').trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === clean.length - 1) {
    return 'direct';
  }
  const localPart = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);

  if (isDisposableEmailDomain(domain)) {
    return 'disposable';
  }

  const baseLocal = localPart.split('+')[0] ?? localPart;
  if (ROLE_EMAIL_PREFIXES.has(baseLocal)) {
    return 'role';
  }

  return 'direct';
}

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
