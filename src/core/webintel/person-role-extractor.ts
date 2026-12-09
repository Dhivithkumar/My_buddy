import { load as loadHtml } from 'cheerio';
import type { PersonRoleSignal } from './types';

const BANNED_NAME_WORDS = new Set([
  'about',
  'admin',
  'all',
  'appointment',
  'book',
  'business',
  'call',
  'care',
  'center',
  'centre',
  'click',
  'clinic',
  'company',
  'contact',
  'cookie',
  'copyright',
  'dental',
  'email',
  'enquiry',
  'furniture',
  'get',
  'home',
  'hospital',
  'hours',
  'inc',
  'india',
  'info',
  'know',
  'learn',
  'limited',
  'llp',
  'ltd',
  'menu',
  'more',
  'news',
  'online',
  'our',
  'page',
  'phone',
  'policy',
  'privacy',
  'pvt',
  'read',
  'rights',
  'search',
  'service',
  'services',
  'shop',
  'site',
  'solutions',
  'store',
  'support',
  'team',
  'terms',
  'tiruppur',
  'us',
  'view',
  'website',
]);

const ROLE_TITLES_PATTERN =
  'Co-Founder|Founder|Owner|Proprietor|Managing Director|Sales Director|Marketing Director|Medical Director|Technical Director|Creative Director|General Manager|Operations Manager|Clinic Head|Director|CEO|Chief\\s+[A-Za-z]+|Principal|Partner|Manager';

const ROLE_QUICK_HINT_RE =
  /application\/ld\+json|\b(?:founder|owner|proprietor|director|ceo|chief|principal|partner|manager)\b/i;

const ROLE_BEFORE_NAME_RE = new RegExp(
  `\\b(${ROLE_TITLES_PATTERN}(?:\\s*&\\s*(?:CEO|Director|Founder))?)\\s*[:\\-–—]\\s*((?:Dr\\.?\\s+)?[A-Z][a-zA-Z.]{1,20}(?:\\s+[A-Z][a-zA-Z.]{1,20}){1,3})\\b`,
);

const NAME_BEFORE_ROLE_RE = new RegExp(
  `\\b((?:Dr\\.?\\s+)?[A-Z][a-zA-Z.]{1,20}(?:\\s+[A-Z][a-zA-Z.]{1,20}){1,3})\\s*[,\\-–—]\\s*(${ROLE_TITLES_PATTERN}(?:\\s*&\\s*(?:CEO|Director|Founder))?)\\b`,
);

const NAME_PAREN_ROLE_RE = new RegExp(
  `\\b((?:Dr\\.?\\s+)?[A-Z][a-zA-Z.]{1,20}(?:\\s+[A-Z][a-zA-Z.]{1,20}){1,3})\\s*\\(\\s*(${ROLE_TITLES_PATTERN})\\s*\\)`,
);

function cleanSpace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

export function isPlausiblePersonName(rawName: string): boolean {
  const cleaned = cleanSpace(rawName);
  if (cleaned.length < 4 || cleaned.length > 48) {
    return false;
  }
  if (/\d/.test(cleaned)) {
    return false;
  }
  const tokens = cleaned
    .replace(/^Dr\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length < 1 || tokens.length > 4) {
    return false;
  }
  for (const token of tokens) {
    const lower = token.toLowerCase().replace(/[^a-z]/g, '');
    if (!lower || BANNED_NAME_WORDS.has(lower)) {
      return false;
    }
  }
  return true;
}

function collectJsonLdNodes(node: unknown, results: PersonRoleSignal[], pageUrl: string): void {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdNodes(item, results, pageUrl);
    }
    return;
  }

  const record = node as Record<string, unknown>;
  if (Array.isArray(record['@graph'])) {
    collectJsonLdNodes(record['@graph'], results, pageUrl);
  }

  const extractPersonEntry = (personVal: unknown, fallbackRole: string): void => {
    if (!personVal || typeof personVal !== 'object') {
      if (typeof personVal === 'string' && isPlausiblePersonName(personVal)) {
        results.push({
          personName: cleanSpace(personVal),
          roleDesignation: fallbackRole,
          email: null,
          phone: null,
          sourceUrl: pageUrl,
        });
      }
      return;
    }
    if (Array.isArray(personVal)) {
      for (const item of personVal) {
        extractPersonEntry(item, fallbackRole);
      }
      return;
    }
    const p = personVal as Record<string, unknown>;
    const name = typeof p.name === 'string' ? cleanSpace(p.name) : null;
    const roleRaw =
      typeof p.jobTitle === 'string'
        ? cleanSpace(p.jobTitle)
        : typeof p.contactType === 'string'
          ? cleanSpace(p.contactType)
          : fallbackRole;
    const email = typeof p.email === 'string' ? cleanSpace(p.email.replace(/^mailto:/i, '')) : null;
    const phone =
      typeof p.telephone === 'string' ? cleanSpace(p.telephone.replace(/^tel:/i, '')) : null;

    if (name && isPlausiblePersonName(name)) {
      results.push({
        personName: name,
        roleDesignation: roleRaw,
        email,
        phone,
        sourceUrl: pageUrl,
      });
    } else if ((email || phone) && roleRaw) {
      results.push({
        personName: null,
        roleDesignation: roleRaw,
        email,
        phone,
        sourceUrl: pageUrl,
      });
    }
  };

  if (record.founder) extractPersonEntry(record.founder, 'Founder');
  if (record.founders) extractPersonEntry(record.founders, 'Founder');
  if (record.employee) extractPersonEntry(record.employee, 'Team Member');
  if (record.employees) extractPersonEntry(record.employees, 'Team Member');
  if (record.author) extractPersonEntry(record.author, 'Author');
  if (record.contactPoint) extractPersonEntry(record.contactPoint, 'Contact Desk');

  const typeVal = record['@type'];
  const isPerson =
    typeVal === 'Person' || (Array.isArray(typeVal) && typeVal.includes('Person'));
  if (isPerson) {
    extractPersonEntry(record, 'Key Contact');
  } else if (typeVal && record.email) {
    const emailValues = Array.isArray(record.email) ? record.email : [record.email];
    for (const rawVal of emailValues) {
      if (typeof rawVal !== 'string') continue;
      const email = cleanSpace(rawVal.replace(/^mailto:/i, '').split('?')[0] ?? '');
      if (!email) continue;
      results.push({
        personName: null,
        roleDesignation: 'Organization',
        email,
        phone: null,
        sourceUrl: pageUrl,
      });
    }
  }
}

/**
 * Extracts explicit owner, founder, doctor, or leadership attributions from JSON-LD
 * and visible team/about/contact page markup without fabricating email addresses.
 */
export function extractPeopleAndRolesFromHtml(html: string, pageUrl: string): PersonRoleSignal[] {
  if (!ROLE_QUICK_HINT_RE.test(html)) {
    return [];
  }

  const $ = loadHtml(html);
  const rawSignals: PersonRoleSignal[] = [];

  // 1) Parse JSON-LD scripts
  $('script[type="application/ld+json"]').each((_idx, el) => {
    const content = $(el).html();
    if (!content) return;
    try {
      const parsed: unknown = JSON.parse(content);
      collectJsonLdNodes(parsed, rawSignals, pageUrl);
    } catch {
      // Ignore malformed JSON-LD blocks cleanly
    }
  });

  // 2) Conservative visible DOM attribution on clean text elements
  $('script, style, noscript, svg, template').remove();

  $('h1, h2, h3, h4, h5, p, li, strong, td, span').each((_idx, el) => {
    const text = cleanSpace($(el).text());
    if (!text || text.length > 220) {
      return;
    }

    let personName: string | null = null;
    let roleDesignation: string | null = null;

    const m1 = text.match(ROLE_BEFORE_NAME_RE);
    if (m1?.[1] && m1[2]) {
      roleDesignation = cleanSpace(m1[1]);
      personName = cleanSpace(m1[2]);
    } else {
      const m2 = text.match(NAME_BEFORE_ROLE_RE) ?? text.match(NAME_PAREN_ROLE_RE);
      if (m2?.[1] && m2[2]) {
        personName = cleanSpace(m2[1]);
        roleDesignation = cleanSpace(m2[2]);
      }
    }

    if (!personName || !roleDesignation || !isPlausiblePersonName(personName)) {
      return;
    }

    // Check immediate container for dedicated mailto/tel links (never guess)
    const card = $(el).closest('div, li, article, section, td, tr');
    let email: string | null = null;
    let phone: string | null = null;
    if (card.length > 0) {
      const mailLinks = card.find('a[href^="mailto:"]');
      if (mailLinks.length === 1) {
        const href = mailLinks.first().attr('href') ?? '';
        email = href.slice(7).split('?')[0]?.trim() || null;
      }
      const telLinks = card.find('a[href^="tel:"]');
      if (telLinks.length === 1) {
        const href = telLinks.first().attr('href') ?? '';
        phone = href.slice(4).split('?')[0]?.trim() || null;
      }
    }

    rawSignals.push({
      personName,
      roleDesignation,
      email,
      phone,
      sourceUrl: pageUrl,
    });
  });

  // Deduplicate cleanly, preferring entries with fuller contact/role details
  const dedup = new Map<string, PersonRoleSignal>();
  for (const sig of rawSignals) {
    const key = `${(sig.personName ?? '').toLowerCase()}::${(sig.roleDesignation ?? '').toLowerCase()}::${(sig.email ?? '').toLowerCase()}::${(sig.phone ?? '').toLowerCase()}`;
    if (!dedup.has(key)) {
      dedup.set(key, sig);
    }
  }

  return Array.from(dedup.values()).slice(0, 15);
}
