import type { SharedSuppressionReason, SuppressionRecord } from '../../shared/types';
import type { SuppressionCheckTarget, SuppressionMatchResult } from './types';

export function normalizeEmailForSuppression(email: string | null | undefined): string | null {
  if (!email) {
    return null;
  }
  const clean = email.trim().toLowerCase();
  return clean.includes('@') ? clean : null;
}

export function extractDomainFromEmail(email: string | null | undefined): string | null {
  const norm = normalizeEmailForSuppression(email);
  if (!norm) {
    return null;
  }
  const atIndex = norm.lastIndexOf('@');
  if (atIndex === -1) {
    return null;
  }
  const domain = norm.slice(atIndex + 1).replace(/^www\./, '').trim();
  return domain || null;
}

export function normalizeDomainForSuppression(domain: string | null | undefined): string | null {
  if (!domain) {
    return null;
  }
  const clean = domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    ?.replace(/^www\./, '');
  return clean || null;
}

export function normalizePhoneForSuppression(phone: string | null | undefined): string | null {
  if (!phone) {
    return null;
  }
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 6 ? digits : null;
}

export function matchSuppression(
  target: SuppressionCheckTarget,
  suppressions: readonly SuppressionRecord[],
): SuppressionMatchResult {
  if (target.businessDoNotContact) {
    return {
      suppressed: true,
      matchedRecordId: null,
      matchedField: 'do_not_contact',
      matchedValue: 'business.do_not_contact',
      reason: 'manual',
      message: 'Business is marked Do Not Contact.',
    };
  }

  const emailNorm = normalizeEmailForSuppression(target.email);
  const emailDomain = extractDomainFromEmail(emailNorm);
  const websiteDomain = normalizeDomainForSuppression(target.domain);
  const phoneNorm = normalizePhoneForSuppression(target.phone);

  for (const record of suppressions) {
    if (record.entityType === 'email' && emailNorm && record.valueNorm.toLowerCase() === emailNorm) {
      return {
        suppressed: true,
        matchedRecordId: record.id,
        matchedField: 'email',
        matchedValue: emailNorm,
        reason: record.reason as SharedSuppressionReason,
        message: `Recipient email "${emailNorm}" is on the suppression list (${record.reason}).`,
      };
    }

    if (record.entityType === 'domain') {
      const recDomain = normalizeDomainForSuppression(record.valueNorm);
      if (recDomain && ((emailDomain && recDomain === emailDomain) || (websiteDomain && recDomain === websiteDomain))) {
        return {
          suppressed: true,
          matchedRecordId: record.id,
          matchedField: 'domain',
          matchedValue: recDomain,
          reason: record.reason as SharedSuppressionReason,
          message: `Domain "${recDomain}" is on the suppression list (${record.reason}).`,
        };
      }
    }

    if (record.entityType === 'phone' && phoneNorm) {
      const recPhone = normalizePhoneForSuppression(record.valueNorm);
      if (recPhone && recPhone === phoneNorm) {
        return {
          suppressed: true,
          matchedRecordId: record.id,
          matchedField: 'phone',
          matchedValue: phoneNorm,
          reason: record.reason as SharedSuppressionReason,
          message: `Phone number "${phoneNorm}" is on the suppression list (${record.reason}).`,
        };
      }
    }
  }

  return {
    suppressed: false,
    matchedRecordId: null,
    matchedField: null,
    matchedValue: null,
    reason: null,
    message: null,
  };
}
