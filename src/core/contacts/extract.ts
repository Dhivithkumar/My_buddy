import type { ContactPointType, HtmlSignals, WebsiteClassification } from '../webintel/types';
import {
  normalizeContactPhone,
  normalizeEmailAddresses,
  normalizeSocialOrContactUrl,
  normalizeWhatsappContact,
} from './normalize';

export interface ExtractedContactCandidate {
  type: ContactPointType;
  value: string;
  valueNorm: string;
  fromOfficialWebsite: boolean;
  emailDomain: string | null;
  personName?: string | null;
  roleDesignation?: string | null;
  sourceUrl?: string | null;
}

function addIfMissing(
  map: Map<string, ExtractedContactCandidate>,
  candidate: ExtractedContactCandidate,
): void {
  const key = `${candidate.type}::${candidate.valueNorm}`;
  const existing = map.get(key);
  if (!existing) {
    map.set(key, candidate);
    return;
  }
  map.set(key, {
    ...existing,
    value: candidate.fromOfficialWebsite && !existing.fromOfficialWebsite ? candidate.value : existing.value,
    fromOfficialWebsite: existing.fromOfficialWebsite || candidate.fromOfficialWebsite,
    personName: existing.personName ?? candidate.personName ?? null,
    roleDesignation: existing.roleDesignation ?? candidate.roleDesignation ?? null,
    sourceUrl: existing.sourceUrl ?? candidate.sourceUrl ?? null,
  });
}

export function isOfficialWebsiteClass(classification: WebsiteClassification | null | undefined): boolean {
  return (
    classification === 'CONFIRMED_OFFICIAL_WEBSITE' ||
    classification === 'WEBSITE_POSSIBLY_OUTDATED'
  );
}

/**
 * Extracts and deduplicates contacts from HTML signals (preferring official websites)
 * without fabricating guessed email addresses.
 */
export function extractContactsFromHtmlSignals(
  signals: HtmlSignals,
  countryCode: string | null,
  fromOfficialWebsite: boolean,
): ExtractedContactCandidate[] {
  const map = new Map<string, ExtractedContactCandidate>();
  const defaultSourceUrl = signals.pageUrl ?? null;

  // Associate explicit owner/role contacts discovered in JSON-LD or team cards first
  for (const personRole of signals.personRoles ?? []) {
    if (personRole.email) {
      for (const norm of normalizeEmailAddresses(personRole.email)) {
        if (norm.valid && norm.emailNorm) {
          addIfMissing(map, {
            type: 'email',
            value: norm.email,
            valueNorm: norm.emailNorm,
            fromOfficialWebsite,
            emailDomain: norm.domain,
            personName: personRole.personName ?? null,
            roleDesignation: personRole.roleDesignation ?? null,
            sourceUrl: personRole.sourceUrl || defaultSourceUrl,
          });
        }
      }
    }
    if (personRole.phone) {
      const norm = normalizeContactPhone(personRole.phone, countryCode);
      if (norm.valid && norm.valueNorm) {
        addIfMissing(map, {
          type: 'phone',
          value: norm.value,
          valueNorm: norm.valueNorm,
          fromOfficialWebsite,
          emailDomain: null,
          personName: personRole.personName ?? null,
          roleDesignation: personRole.roleDesignation ?? null,
          sourceUrl: personRole.sourceUrl || defaultSourceUrl,
        });
      }
    }
  }

  for (const rawEmail of [...signals.mailtoEmails, ...signals.textEmails]) {
    for (const norm of normalizeEmailAddresses(rawEmail)) {
      if (norm.valid && norm.emailNorm) {
        addIfMissing(map, {
          type: 'email',
          value: norm.email,
          valueNorm: norm.emailNorm,
          fromOfficialWebsite,
          emailDomain: norm.domain,
          sourceUrl: defaultSourceUrl,
        });
      }
    }
  }

  for (const rawPhone of [...signals.telPhones, ...signals.textPhones]) {
    const norm = normalizeContactPhone(rawPhone, countryCode);
    if (norm.valid && norm.valueNorm) {
      addIfMissing(map, {
        type: 'phone',
        value: norm.value,
        valueNorm: norm.valueNorm,
        fromOfficialWebsite,
        emailDomain: null,
        sourceUrl: defaultSourceUrl,
      });
    }
  }

  for (const rawWa of signals.whatsappLinks) {
    const norm = normalizeWhatsappContact(rawWa, countryCode);
    if (norm.valid && norm.valueNorm) {
      addIfMissing(map, {
        type: 'whatsapp',
        value: norm.value,
        valueNorm: norm.valueNorm,
        fromOfficialWebsite,
        emailDomain: null,
      });
    }
  }

  for (const rawSocial of signals.socialLinks) {
    const norm = normalizeSocialOrContactUrl(rawSocial);
    if (norm.valid && norm.valueNorm) {
      addIfMissing(map, {
        type: 'social',
        value: norm.value,
        valueNorm: norm.valueNorm,
        fromOfficialWebsite,
        emailDomain: null,
      });
    }
  }

  for (const rawContactPage of signals.contactLinks) {
    const norm = normalizeSocialOrContactUrl(rawContactPage);
    if (norm.valid && norm.valueNorm) {
      addIfMissing(map, {
        type: 'contact_page',
        value: norm.value,
        valueNorm: norm.valueNorm,
        fromOfficialWebsite,
        emailDomain: null,
      });
    }
  }

  return [...map.values()];
}

/**
 * Extracts normalized contact points from raw discovery / business columns.
 */
export function extractContactsFromRawBusiness(input: {
  primaryPhoneRaw: string | null;
  primaryPhoneE164: string | null;
  emailRaw: string | null;
  countryCode: string | null;
  denylistedSocialUrls: readonly string[];
  rawPayloads: ReadonlyArray<{ payloadJson: string }>;
}): ExtractedContactCandidate[] {
  const map = new Map<string, ExtractedContactCandidate>();

  const phonesToTry = [input.primaryPhoneE164, input.primaryPhoneRaw];
  const emailsToTry = [input.emailRaw];
  const waToTry: string[] = [];
  const socialToTry: string[] = [...input.denylistedSocialUrls];

  for (const raw of input.rawPayloads) {
    try {
      const payload = JSON.parse(raw.payloadJson) as Record<string, unknown>;
      const tags =
        payload.tags && typeof payload.tags === 'object' && !Array.isArray(payload.tags)
          ? (payload.tags as Record<string, unknown>)
          : payload;

      for (const k of ['phone', 'contact:phone', 'mobile']) {
        const v = tags[k];
        if (typeof v === 'string') phonesToTry.push(v);
      }
      for (const k of ['email', 'contact:email', 'emails']) {
        const v = tags[k];
        if (typeof v === 'string') {
          emailsToTry.push(v);
        } else if (Array.isArray(v)) {
          for (const item of v) {
            if (typeof item === 'string') emailsToTry.push(item);
          }
        }
      }
      if (tags !== payload && Array.isArray(payload.emails)) {
        for (const item of payload.emails) {
          if (typeof item === 'string') emailsToTry.push(item);
        }
      }
      for (const k of ['contact:whatsapp', 'whatsapp']) {
        const v = tags[k];
        if (typeof v === 'string') waToTry.push(v);
      }
      for (const k of [
        'contact:facebook',
        'contact:instagram',
        'contact:linkedin',
        'contact:youtube',
        'contact:twitter',
      ]) {
        const v = tags[k];
        if (typeof v === 'string') socialToTry.push(v);
      }
    } catch {
      // ignore invalid JSON cleanly
    }
  }

  for (const rawPhone of phonesToTry) {
    const norm = normalizeContactPhone(rawPhone, input.countryCode);
    if (norm.valid && norm.valueNorm) {
      addIfMissing(map, {
        type: 'phone',
        value: norm.value,
        valueNorm: norm.valueNorm,
        fromOfficialWebsite: false,
        emailDomain: null,
      });
    }
  }

  for (const rawEmail of emailsToTry) {
    for (const norm of normalizeEmailAddresses(rawEmail)) {
      if (norm.valid && norm.emailNorm) {
        addIfMissing(map, {
          type: 'email',
          value: norm.email,
          valueNorm: norm.emailNorm,
          fromOfficialWebsite: false,
          emailDomain: norm.domain,
        });
      }
    }
  }

  for (const rawWa of waToTry) {
    const norm = normalizeWhatsappContact(rawWa, input.countryCode);
    if (norm.valid && norm.valueNorm) {
      addIfMissing(map, {
        type: 'whatsapp',
        value: norm.value,
        valueNorm: norm.valueNorm,
        fromOfficialWebsite: false,
        emailDomain: null,
      });
    }
  }

  for (const rawSocial of socialToTry) {
    const norm = normalizeSocialOrContactUrl(rawSocial);
    if (norm.valid && norm.valueNorm) {
      addIfMissing(map, {
        type: 'social',
        value: norm.value,
        valueNorm: norm.valueNorm,
        fromOfficialWebsite: false,
        emailDomain: null,
      });
    }
  }

  return [...map.values()];
}
