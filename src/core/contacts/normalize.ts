import { parse as parseDomain } from 'tldts';
import { normalizePhoneNumber } from '../normalize/phone';
import { normalizeWebsiteUrl } from '../webintel/url';

const EMAIL_SUBSET_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const ASSET_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp|svg|ico|css|js|woff2?|ttf|eot|pdf)$/i;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  'temp-mail.org',
  'temp-mail.io',
  'tmpmail.org',
  'tmpmail.net',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamail.biz',
  'sharklasers.com',
  'grr.la',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  '10minutemail.com',
  '10minutemail.net',
  'throwawaymail.com',
  'trashmail.com',
  'trashmail.net',
  'maildrop.cc',
  'getnada.com',
  'dispostable.com',
  'fakeinbox.com',
  'mintemail.com',
  'mohmal.com',
  'emailondeck.com',
  'burnermail.io',
  'inboxkitten.com',
  'getairmail.com',
  'discard.email',
]);

/**
 * Returns true if the given email domain (or a parent domain of it) is a known
 * disposable / temporary inbox provider.
 */
export function isDisposableEmailDomain(domain: string | null | undefined): boolean {
  const clean = (domain ?? '').trim().toLowerCase().replace(/^@+/, '');
  if (!clean) {
    return false;
  }
  if (DISPOSABLE_EMAIL_DOMAINS.has(clean)) {
    return true;
  }
  for (const disposable of DISPOSABLE_EMAIL_DOMAINS) {
    if (clean.endsWith(`.${disposable}`)) {
      return true;
    }
  }
  return false;
}

export interface NormalizedEmailResult {
  valid: boolean;
  email: string;
  emailNorm: string | null;
  domain: string | null;
  reason?: string;
}

function normalizeSingleEmail(rawInput: string): NormalizedEmailResult {
  const raw = rawInput.trim();
  if (!raw) {
    return { valid: false, email: '', emailNorm: null, domain: null, reason: 'Empty email' };
  }

  let cleaned = raw.replace(/^mailto:/i, '').split('?')[0]?.trim() ?? '';
  cleaned = cleaned.replace(/[<>"'(),;:\s]+$/g, '').replace(/^[<>"'(),;:\s]+/g, '');
  const lower = cleaned.toLowerCase();

  if (!lower || lower.length > 254) {
    return { valid: false, email: raw, emailNorm: null, domain: null, reason: 'Invalid length' };
  }

  if (ASSET_EXTENSION_RE.test(lower)) {
    return {
      valid: false,
      email: raw,
      emailNorm: null,
      domain: null,
      reason: 'Static asset filename is not an email address',
    };
  }

  if (!EMAIL_SUBSET_RE.test(lower)) {
    return {
      valid: false,
      email: raw,
      emailNorm: null,
      domain: null,
      reason: 'Failed RFC 5322 subset syntax check',
    };
  }

  const atIdx = lower.lastIndexOf('@');
  const localPart = lower.slice(0, atIdx);
  const domainPart = lower.slice(atIdx + 1);
  if (!localPart || localPart.length > 64 || localPart.includes('..')) {
    return { valid: false, email: raw, emailNorm: null, domain: null, reason: 'Invalid local part' };
  }

  const parsedDomain = parseDomain(domainPart, { allowPrivateDomains: false });
  if (!parsedDomain.isIcann || !parsedDomain.domain) {
    return {
      valid: false,
      email: raw,
      emailNorm: null,
      domain: null,
      reason: 'Email domain is not a valid ICANN domain',
    };
  }

  return {
    valid: true,
    email: cleaned,
    emailNorm: lower,
    domain: parsedDomain.hostname?.toLowerCase() ?? domainPart,
  };
}

/**
 * Splits comma- or semicolon-separated email strings (including multi-recipient mailto links)
 * and returns all valid normalized email addresses, deduplicated by normalized value.
 */
export function normalizeEmailAddresses(rawInput: string | null | undefined): NormalizedEmailResult[] {
  const raw = rawInput?.trim() ?? '';
  if (!raw) {
    return [];
  }

  const stripped = raw.replace(/^mailto:/i, '').split('?')[0]?.trim() ?? '';
  if (!stripped) {
    return [];
  }

  const seen = new Set<string>();
  const results: NormalizedEmailResult[] = [];
  for (const part of stripped.split(/[,;]+/)) {
    const normalized = normalizeSingleEmail(part);
    if (normalized.valid && normalized.emailNorm && !seen.has(normalized.emailNorm)) {
      seen.add(normalized.emailNorm);
      results.push(normalized);
    }
  }
  return results;
}

/**
 * Normalizes and validates an email address against a safe RFC 5322 subset and
 * public suffix domain validation. Rejects static asset strings (e.g. icon@2x.png)
 * and never invents or guesses email addresses.
 */
export function normalizeEmailAddress(rawInput: string | null | undefined): NormalizedEmailResult {
  const raw = rawInput?.trim() ?? '';
  if (!raw) {
    return { valid: false, email: '', emailNorm: null, domain: null, reason: 'Empty email' };
  }

  const stripped = raw.replace(/^mailto:/i, '').split('?')[0]?.trim() ?? '';
  if (stripped.includes(',') || stripped.includes(';')) {
    const candidates = normalizeEmailAddresses(raw);
    if (candidates.length > 0) {
      return candidates[0]!;
    }
  }

  return normalizeSingleEmail(raw);
}

export function normalizeContactPhone(
  rawPhone: string | null | undefined,
  countryCode?: string | null,
): { valid: boolean; value: string; valueNorm: string | null } {
  const fallbackCountry = countryCode?.trim().toUpperCase() || null;
  const result = normalizePhoneNumber(rawPhone, fallbackCountry);
  if (!result.raw) {
    return { valid: false, value: '', valueNorm: null };
  }
  return {
    valid: result.e164 !== null,
    value: result.raw,
    valueNorm: result.e164,
  };
}

export function normalizeWhatsappContact(
  rawValue: string | null | undefined,
  countryCode?: string | null,
): { valid: boolean; value: string; valueNorm: string | null } {
  const trimmed = rawValue?.trim() ?? '';
  if (!trimmed) {
    return { valid: false, value: '', valueNorm: null };
  }

  const digitsMatch = trimmed.match(/(?:wa\.me\/|phone=)?(\+?\d[\d\s\-()]{6,18}\d)/i);
  const phoneCandidate = digitsMatch?.[1] ?? trimmed;
  const normalizedPhone = normalizeContactPhone(
    phoneCandidate.startsWith('+') || !/^\d+$/.test(phoneCandidate)
      ? phoneCandidate
      : `+${phoneCandidate}`,
    countryCode,
  );
  if (!normalizedPhone.valid || !normalizedPhone.valueNorm) {
    return { valid: false, value: trimmed, valueNorm: null };
  }

  const digitsOnly = normalizedPhone.valueNorm.replace(/^\+/, '');
  return {
    valid: true,
    value: trimmed,
    valueNorm: `https://wa.me/${digitsOnly}`,
  };
}

export function normalizeSocialOrContactUrl(
  rawUrl: string | null | undefined,
): { valid: boolean; value: string; valueNorm: string | null } {
  const trimmed = rawUrl?.trim() ?? '';
  if (!trimmed) {
    return { valid: false, value: '', valueNorm: null };
  }
  const normalized = normalizeWebsiteUrl(trimmed, new Set<string>());
  if (!normalized) {
    return { valid: false, value: trimmed, valueNorm: null };
  }
  return {
    valid: true,
    value: trimmed,
    valueNorm: normalized.normalizedUrl,
  };
}
