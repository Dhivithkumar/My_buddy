import { parse as parseDomain } from 'tldts';

const TRACKING_QUERY_PREFIXES = ['utm_'];
const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'ref_src',
  'si',
]);

export interface NormalizedWebsiteUrl {
  normalizedUrl: string;
  origin: string;
  hostname: string;
  registrableDomain: string | null;
  isDenylisted: boolean;
}

export function isDomainDenylisted(
  hostname: string | null,
  registrableDomain: string | null,
  denylist: ReadonlySet<string>,
): boolean {
  const host = hostname?.trim().toLowerCase() ?? '';
  const reg = registrableDomain?.trim().toLowerCase() ?? '';
  if (!host) {
    return false;
  }
  if ((reg && denylist.has(reg)) || denylist.has(host)) {
    return true;
  }
  for (const denied of denylist) {
    if (host.endsWith(`.${denied}`)) {
      return true;
    }
  }
  return false;
}

function addDefaultHttpsScheme(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  return `https://${trimmed}`;
}

/**
 * Normalizes a candidate business website URL: validates http/https scheme, strips
 * fragments and common tracking query parameters, normalizes default ports and
 * trailing slashes, and evaluates denylist membership via tldts.
 */
export function normalizeWebsiteUrl(
  rawUrl: string | null | undefined,
  denylist: ReadonlySet<string>,
): NormalizedWebsiteUrl | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https?:/i.test(trimmed)) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(addDefaultHttpsScheme(trimmed));
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return null;
  }

  if (parsedUrl.username || parsedUrl.password) {
    return null;
  }

  // Strip default port
  if (
    (parsedUrl.protocol === 'http:' && parsedUrl.port === '80') ||
    (parsedUrl.protocol === 'https:' && parsedUrl.port === '443')
  ) {
    parsedUrl.port = '';
  }

  parsedUrl.hash = '';

  const keysToDelete: string[] = [];
  parsedUrl.searchParams.forEach((_value, key) => {
    const lower = key.toLowerCase();
    if (
      TRACKING_QUERY_PARAMS.has(lower) ||
      TRACKING_QUERY_PREFIXES.some((prefix) => lower.startsWith(prefix))
    ) {
      keysToDelete.push(key);
    }
  });
  for (const key of keysToDelete) {
    parsedUrl.searchParams.delete(key);
  }

  if (parsedUrl.pathname.length > 1 && parsedUrl.pathname.endsWith('/')) {
    parsedUrl.pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
  } else if (!parsedUrl.pathname) {
    parsedUrl.pathname = '/';
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  const domainInfo = parseDomain(hostname, { allowPrivateDomains: true });
  const registrableDomain =
    (domainInfo.isIcann || domainInfo.isPrivate) && domainInfo.domain
      ? domainInfo.domain.toLowerCase()
      : null;

  const isDenylisted = isDomainDenylisted(hostname, registrableDomain, denylist);

  return {
    normalizedUrl: parsedUrl.toString(),
    origin: `${parsedUrl.protocol}//${parsedUrl.host}`,
    hostname,
    registrableDomain,
    isDenylisted,
  };
}

/**
 * Resolves an href discovered on an inspected website only if it resolves cleanly
 * within the exact same registrable domain as the base page.
 */
export function buildSameSiteUrl(
  baseUrl: string,
  href: string,
): { url: string; pathname: string } | null {
  const cleanedHref = href.trim();
  if (!cleanedHref || cleanedHref.startsWith('#')) {
    return null;
  }
  if (/^(javascript|mailto|tel|sms|data|blob):/i.test(cleanedHref)) {
    return null;
  }

  let base: URL;
  let resolved: URL;
  try {
    base = new URL(baseUrl);
    resolved = new URL(cleanedHref, base);
  } catch {
    return null;
  }

  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    return null;
  }

  const baseParsed = parseDomain(base.hostname.toLowerCase(), { allowPrivateDomains: true });
  const targetParsed = parseDomain(resolved.hostname.toLowerCase(), {
    allowPrivateDomains: true,
  });

  if (!baseParsed.domain || baseParsed.domain !== targetParsed.domain) {
    return null;
  }

  resolved.hash = '';
  return {
    url: resolved.toString(),
    pathname: resolved.pathname.toLowerCase(),
  };
}

const CONTACT_ABOUT_PATH_RE =
  /\/(contact|contact-us|contactus|reach-us|get-in-touch|about|about-us|team|our-team|leadership|founders|management|staff|people|owners)(\/|$|\.html?|\.php)/i;

export function isHighValueSubpagePath(pathname: string): boolean {
  return CONTACT_ABOUT_PATH_RE.test(pathname);
}
