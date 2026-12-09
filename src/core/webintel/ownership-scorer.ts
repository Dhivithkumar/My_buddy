import { parse as parseDomain } from 'tldts';
import { jaroWinklerSimilarity } from '../entity/jaro-winkler';
import { normalizeBusinessName } from '../normalize/name';
import { normalizePhoneNumber } from '../normalize/phone';
import type {
  HtmlSignals,
  OwnershipRuleHit,
  OwnershipScoreBreakdown,
  WebsiteSourceOrigin,
} from './types';

export interface OwnershipBusinessContext {
  displayName: string;
  nameNorm: string;
  primaryPhoneE164: string | null;
  countryCode: string | null;
  city: string | null;
  addressJson: string;
  osmEmailDomains: readonly string[];
}

export interface OwnershipScoringInput {
  business: OwnershipBusinessContext;
  candidateDomain: string;
  sourceOrigin: WebsiteSourceOrigin;
  isDenylisted: boolean;
  signals: HtmlSignals | null;
}

const GENERIC_ADDRESS_WORDS = new Set([
  'road',
  'street',
  'lane',
  'main',
  'cross',
  'near',
  'opposite',
  'india',
  'tamil',
  'nadu',
  'floor',
  'building',
  'complex',
  'nagar',
]);

function extractSitePhonesE164(
  signals: HtmlSignals,
  countryCode: string | null,
): Set<string> {
  const phones = new Set<string>();
  const fallbackCountry = countryCode?.trim().toUpperCase() || null;

  for (const rawTel of [...signals.telPhones, ...signals.textPhones]) {
    const normalized = normalizePhoneNumber(rawTel, fallbackCountry);
    if (normalized.e164) {
      phones.add(normalized.e164);
    }
  }

  for (const waUrl of signals.whatsappLinks) {
    const digitsMatch = waUrl.match(/(?:wa\.me\/|phone=)(\+?\d{7,15})/i);
    if (digitsMatch?.[1]) {
      const candidate = digitsMatch[1].startsWith('+')
        ? digitsMatch[1]
        : `+${digitsMatch[1]}`;
      const normalized = normalizePhoneNumber(candidate, fallbackCountry);
      if (normalized.e164) {
        phones.add(normalized.e164);
      }
    }
  }

  return phones;
}

function bestHeaderNameSimilarity(
  businessNameNorm: string,
  signals: HtmlSignals,
): { maxSimilarity: number; matchedAgainst: string | null } {
  if (!businessNameNorm) {
    return { maxSimilarity: 0, matchedAgainst: null };
  }

  const candidateHeaders = [signals.ogSiteName, signals.title, signals.headerTitle].filter(
    (s): s is string => Boolean(s && s.trim()),
  );

  let maxSimilarity = 0;
  let matchedAgainst: string | null = null;

  for (const rawHeader of candidateHeaders) {
    const pieces = [
      rawHeader,
      ...rawHeader.split(/[|–—\-:•·/]+/).map((p) => p.trim()),
    ];

    for (const piece of pieces) {
      if (piece.length < 2) continue;
      const normPiece = normalizeBusinessName(piece);
      if (!normPiece) continue;
      const sim = jaroWinklerSimilarity(businessNameNorm, normPiece);
      if (sim > maxSimilarity) {
        maxSimilarity = sim;
        matchedAgainst = piece;
      }
    }
  }

  return { maxSimilarity, matchedAgainst };
}

function extractAddressTokens(
  addressJson: string,
  city: string | null,
): { postalCodes: string[]; tokens: string[] } {
  const postalCodes: string[] = [];
  const rawParts: string[] = [];

  try {
    const parsed = JSON.parse(addressJson) as Record<string, unknown>;
    for (const key of ['street', 'locality', 'suburb', 'neighbourhood', 'line1', 'full', 'road']) {
      const val = parsed[key];
      if (typeof val === 'string' && val.trim()) {
        rawParts.push(val.trim());
      }
    }
    const postal = parsed.postalCode ?? parsed.postcode ?? parsed.pin;
    if (typeof postal === 'string' && postal.trim().length >= 4) {
      postalCodes.push(postal.trim().toLowerCase().replace(/\s+/g, ''));
    }
    if (typeof parsed.full === 'string') {
      const pinMatches = parsed.full.match(/\b\d{6}\b/g) ?? [];
      postalCodes.push(...pinMatches);
    }
  } catch {
    // ignore invalid addressJson safely
  }

  if (city?.trim()) {
    rawParts.push(city.trim());
  }

  const tokens = new Set<string>();
  for (const part of rawParts) {
    for (const word of part.toLowerCase().split(/[^a-z0-9]+/)) {
      if (word.length >= 4 && !GENERIC_ADDRESS_WORDS.has(word)) {
        tokens.add(word);
      }
    }
  }

  return {
    postalCodes: [...new Set(postalCodes)],
    tokens: [...tokens],
  };
}

function matchesAddressOrPin(
  business: OwnershipBusinessContext,
  signals: HtmlSignals,
): { matched: boolean; detail: string } {
  const haystack = `${signals.title ?? ''} ${signals.visibleTextSample}`.toLowerCase();
  const haystackCompact = haystack.replace(/\s+/g, '');
  const { postalCodes, tokens } = extractAddressTokens(business.addressJson, business.city);

  for (const pin of postalCodes) {
    if (pin && (haystack.includes(pin) || haystackCompact.includes(pin))) {
      return { matched: true, detail: `Matched postal/PIN code "${pin}"` };
    }
  }

  const matchedTokens = tokens.filter((t) => haystack.includes(t));
  if (matchedTokens.length > 0) {
    return {
      matched: true,
      detail: `Matched locality/street token(s): ${matchedTokens.slice(0, 3).join(', ')}`,
    };
  }

  return { matched: false, detail: 'No street, locality, or PIN code match found on site' };
}

function normalizeEmailDomain(domainOrEmail: string): string | null {
  const cleaned = domainOrEmail.trim().toLowerCase();
  const domainPart = cleaned.includes('@') ? cleaned.split('@')[1] ?? '' : cleaned;
  const parsed = parseDomain(domainPart, { allowPrivateDomains: false });
  return parsed.isIcann && parsed.domain ? parsed.domain.toLowerCase() : null;
}

/**
 * Computes deterministic 0-100 website ownership score using the exact Blueprint Section H
 * positive and negative signal weights.
 */
export function computeOwnershipScore(input: OwnershipScoringInput): OwnershipScoreBreakdown {
  const { business, candidateDomain, sourceOrigin, isDenylisted, signals } = input;
  const rules: OwnershipRuleHit[] = [];

  // +25 URL came from OSM website tag on this business
  const osmTagHit = sourceOrigin === 'osm_tag' && !isDenylisted;
  rules.push({
    rule: 'osm_website_tag',
    points: osmTagHit ? 25 : 0,
    matched: osmTagHit,
    detail: osmTagHit
      ? 'URL sourced from OpenStreetMap website/contact:website tag'
      : 'URL did not originate from an OSM website tag',
  });

  // +30 Business phone (E.164) appears on the site
  let phoneMatched = false;
  let phoneDetail = 'Business has no stored E.164 phone or HTML was not parsed';
  if (business.primaryPhoneE164 && signals) {
    const sitePhones = extractSitePhonesE164(signals, business.countryCode);
    phoneMatched = sitePhones.has(business.primaryPhoneE164);
    phoneDetail = phoneMatched
      ? `Matched E.164 phone ${business.primaryPhoneE164} on website`
      : `Stored phone ${business.primaryPhoneE164} not found among ${sitePhones.size} site phone(s)`;
  }
  rules.push({
    rule: 'phone_on_site',
    points: phoneMatched ? 30 : 0,
    matched: phoneMatched,
    detail: phoneDetail,
  });

  // +20 Name similarity of <title>/og:site_name/header >= 0.85
  let nameMatched = false;
  let nameDetail = 'Insufficient HTML header metadata to match business name';
  if (signals) {
    const businessNorm = business.nameNorm || normalizeBusinessName(business.displayName);
    const { maxSimilarity, matchedAgainst } = bestHeaderNameSimilarity(businessNorm, signals);
    nameMatched = maxSimilarity >= 0.85;
    nameDetail = matchedAgainst
      ? `Best similarity ${maxSimilarity.toFixed(2)} against "${matchedAgainst.slice(0, 60)}"`
      : 'No title/og:site_name/h1 header text found';
  }
  rules.push({
    rule: 'name_similarity',
    points: nameMatched ? 20 : 0,
    matched: nameMatched,
    detail: nameDetail,
  });

  // +15 Street/locality or PIN code appears on the site
  let addressMatched = false;
  let addressDetail = 'No HTML body available for address comparison';
  if (signals) {
    const addrRes = matchesAddressOrPin(business, signals);
    addressMatched = addrRes.matched;
    addressDetail = addrRes.detail;
  }
  rules.push({
    rule: 'address_or_pin_on_site',
    points: addressMatched ? 15 : 0,
    matched: addressMatched,
    detail: addressDetail,
  });

  // +10 Same domain as a contact email on OSM
  const candidateReg = candidateDomain.trim().toLowerCase();
  const matchingOsmEmailDomain = business.osmEmailDomains
    .map(normalizeEmailDomain)
    .find((d) => d !== null && d === candidateReg);
  const emailDomainMatched = Boolean(matchingOsmEmailDomain && !isDenylisted);
  rules.push({
    rule: 'osm_email_domain_match',
    points: emailDomainMatched ? 10 : 0,
    matched: emailDomainMatched,
    detail: emailDomainMatched
      ? `Domain matches OSM contact email domain (${matchingOsmEmailDomain})`
      : 'No matching OSM contact email domain',
  });

  // -100 Domain is a directory/aggregator/social host
  rules.push({
    rule: 'denylisted_host',
    points: isDenylisted ? -100 : 0,
    matched: isDenylisted,
    detail: isDenylisted
      ? `Host ${candidateReg} matches directory/social/aggregator denylist`
      : 'Not on directory/social denylist',
  });

  // -60 Parked-domain or for-sale markers
  const parkedMarkers = signals?.parkedMarkers ?? [];
  const isParked = parkedMarkers.length > 0;
  rules.push({
    rule: 'parked_domain_markers',
    points: isParked ? -60 : 0,
    matched: isParked,
    detail: isParked
      ? `Detected parked/for-sale markers: ${parkedMarkers.join(', ')}`
      : 'No parked-domain markers detected',
  });

  const rawScore = rules.reduce((sum, rule) => sum + rule.points, 0);
  const clampedScore = isDenylisted ? 0 : Math.max(0, Math.min(100, rawScore));

  return {
    rawScore,
    clampedScore,
    isDenylisted,
    isParked,
    rules,
  };
}
