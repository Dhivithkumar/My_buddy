import {
  evaluateCountryAndContactCompliance,
  normalizeCountryCodeList,
  type ComplianceEvaluationInput,
  type ComplianceEvaluationResult,
} from '../compliance/countries';
import type { CountryPolicyResult } from './types';

export function normalizeAllowedCountries(countries: readonly string[]): string[] {
  return normalizeCountryCodeList(countries);
}

/**
 * Enforces outreach country allowlist strictly from business.countryCode.
 * Unknown country codes are ALWAYS blocked (never inferred from email TLD).
 */
export function isCountryAllowedForOutreach(
  businessCountryCode: string | null | undefined,
  allowedCountries: readonly string[],
): CountryPolicyResult {
  const allowlist = normalizeAllowedCountries(allowedCountries);
  if (allowlist.length === 0) {
    return {
      allowed: false,
      normalizedCountry: null,
      reason: 'Outreach country allowlist is empty in Settings.',
    };
  }

  const normalizedCountry = businessCountryCode ? businessCountryCode.trim().toUpperCase() : '';
  if (!normalizedCountry || !/^[A-Z]{2}$/.test(normalizedCountry)) {
    return {
      allowed: false,
      normalizedCountry: null,
      reason: 'Business country is unknown; outreach is blocked until country is verified.',
    };
  }

  if (!allowlist.includes(normalizedCountry)) {
    return {
      allowed: false,
      normalizedCountry,
      reason: `Country "${normalizedCountry}" is outside your allowed outreach countries (${allowlist.join(', ')}).`,
    };
  }

  return {
    allowed: true,
    normalizedCountry,
    reason: null,
  };
}

export function evaluateFullOutreachCountryCompliance(
  input: ComplianceEvaluationInput,
): ComplianceEvaluationResult {
  return evaluateCountryAndContactCompliance(input);
}
