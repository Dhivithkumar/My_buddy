import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

export interface NormalizedPhoneResult {
  e164: string | null;
  raw: string | null;
}

/**
 * Normalizes a phone number to E.164 when valid. Never guesses a country code
 * when no leading '+' or explicit 2-letter ISO country context is available.
 */
export function normalizePhoneNumber(
  rawPhone: string | null | undefined,
  countryCode?: string | null,
): NormalizedPhoneResult {
  const raw = rawPhone?.trim() || null;
  if (!raw) {
    return { e164: null, raw: null };
  }

  const normalizedCountry = countryCode?.trim().toUpperCase();
  const hasExplicitPlus = raw.startsWith('+');
  const validCountry =
    normalizedCountry && /^[A-Z]{2}$/.test(normalizedCountry)
      ? (normalizedCountry as CountryCode)
      : undefined;

  if (!hasExplicitPlus && !validCountry) {
    return { e164: null, raw };
  }

  const parsed = hasExplicitPlus
    ? parsePhoneNumberFromString(raw)
    : parsePhoneNumberFromString(raw, validCountry);

  if (!parsed || !parsed.isValid()) {
    return { e164: null, raw };
  }

  return {
    e164: parsed.number,
    raw,
  };
}
