import { parse as parseDomain } from 'tldts';
import type { WebsiteCandidate } from './types';
import { normalizeWebsiteUrl } from './url';

export interface CandidateCollectionInput {
  businessWebsiteRaw: string | null;
  businessEmailRaw: string | null;
  humanEnteredUrls?: readonly string[];
  rawRecords: ReadonlyArray<{
    sourceCode: string;
    payloadJson: string;
  }>;
  denylist: ReadonlySet<string>;
}

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.in',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'rediffmail.com',
  'proton.me',
  'protonmail.com',
  'zohomail.com',
  'gmx.com',
]);

function extractStrings(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) {
    return [value.trim()];
  }
  if (Array.isArray(value)) {
    return value.flatMap(extractStrings);
  }
  return [];
}

function extractEmailDomain(rawEmail: string): string | null {
  const cleaned = rawEmail.trim().toLowerCase().replace(/^mailto:/, '').split('?')[0] ?? '';
  const atIdx = cleaned.indexOf('@');
  if (atIdx <= 0) return null;
  const domainPart = cleaned.slice(atIdx + 1).trim();
  const parsed = parseDomain(domainPart, { allowPrivateDomains: false });
  if (!parsed.isIcann || !parsed.domain) {
    return null;
  }
  const reg = parsed.domain.toLowerCase();
  if (FREE_EMAIL_DOMAINS.has(reg)) {
    return null;
  }
  return reg;
}

export interface CollectedCandidatesResult {
  candidates: WebsiteCandidate[];
  denylistedSocialOrDirectoryUrls: string[];
  osmEmailDomains: string[];
  hasNonDenylistedOsmTag: boolean;
}

/**
 * Collects candidate website URLs from stored raw records, OSM/discovery tags,
 * email domains, and human entries without fabricating guessed email addresses.
 */
export function collectWebsiteCandidates(
  input: CandidateCollectionInput,
): CollectedCandidatesResult {
  const candidatesByDomain = new Map<string, WebsiteCandidate>();
  const denylistedSocialOrDirectoryUrls = new Set<string>();
  const osmEmailDomains = new Set<string>();
  let hasNonDenylistedOsmTag = false;

  const tryAddCandidate = (
    rawUrl: string,
    sourceOrigin: WebsiteCandidate['sourceOrigin'],
    sourceDetail: string,
  ): void => {
    const normalized = normalizeWebsiteUrl(rawUrl, input.denylist);
    if (!normalized) return;

    if (normalized.isDenylisted) {
      denylistedSocialOrDirectoryUrls.add(normalized.normalizedUrl);
      return;
    }

    if (!normalized.registrableDomain) {
      return;
    }

    if (
      sourceOrigin === 'osm_tag' ||
      sourceOrigin === 'discovery_raw' ||
      sourceOrigin === 'human_entered'
    ) {
      hasNonDenylistedOsmTag = true;
    }

    const existing = candidatesByDomain.get(normalized.registrableDomain);
    if (!existing) {
      candidatesByDomain.set(normalized.registrableDomain, {
        url: normalized.normalizedUrl,
        domain: normalized.registrableDomain,
        sourceOrigin,
        sourceDetail,
        osmEmailDomains: [],
      });
    } else if (sourceOrigin === 'human_entered' || sourceOrigin === 'osm_tag') {
      candidatesByDomain.set(normalized.registrableDomain, {
        ...existing,
        url: normalized.normalizedUrl,
        sourceOrigin,
        sourceDetail,
      });
    }
  };

  for (const url of input.humanEnteredUrls ?? []) {
    tryAddCandidate(url, 'human_entered', 'Entered by user');
  }

  for (const raw of input.rawRecords) {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(raw.payloadJson) as Record<string, unknown>;
    } catch {
      continue;
    }

    const tags =
      payload.tags && typeof payload.tags === 'object' && !Array.isArray(payload.tags)
        ? (payload.tags as Record<string, unknown>)
        : payload;

    const websiteFields = [
      ...extractStrings(tags.website),
      ...extractStrings(tags['contact:website']),
      ...extractStrings(tags.websites),
      ...extractStrings(tags.url),
    ];

    const origin: WebsiteCandidate['sourceOrigin'] =
      raw.sourceCode === 'osm_overpass' ? 'osm_tag' : 'discovery_raw';

    for (const url of websiteFields) {
      tryAddCandidate(url, origin, `${raw.sourceCode} tag`);
    }

    const emailFields = [
      ...extractStrings(tags.email),
      ...extractStrings(tags['contact:email']),
      ...extractStrings(tags.emails),
    ];

    for (const rawEmail of emailFields) {
      const domain = extractEmailDomain(rawEmail);
      if (domain) {
        if (raw.sourceCode === 'osm_overpass') {
          osmEmailDomains.add(domain);
        }
        tryAddCandidate(`https://${domain}`, 'email_domain', `Email domain from ${raw.sourceCode}`);
      }
    }
  }

  if (input.businessWebsiteRaw) {
    tryAddCandidate(
      input.businessWebsiteRaw,
      hasNonDenylistedOsmTag ? 'osm_tag' : 'discovery_raw',
      'Business primary websiteRaw field',
    );
  }

  if (input.businessEmailRaw) {
    const emailDomain = extractEmailDomain(input.businessEmailRaw);
    if (emailDomain) {
      tryAddCandidate(
        `https://${emailDomain}`,
        'email_domain',
        'Business emailRaw domain',
      );
    }
  }

  const emailDomainList = [...osmEmailDomains];
  const candidates = [...candidatesByDomain.values()].map((candidate) => ({
    ...candidate,
    osmEmailDomains: emailDomainList,
  }));

  return {
    candidates,
    denylistedSocialOrDirectoryUrls: [...denylistedSocialOrDirectoryUrls],
    osmEmailDomains: emailDomainList,
    hasNonDenylistedOsmTag,
  };
}
