import { parse as parseDomain } from 'tldts';

export interface NormalizedDomainResult {
  registrableDomain: string | null;
  hostname: string | null;
  isDenylisted: boolean;
}

export function parseDenylistDomains(rawText: string): Set<string> {
  const set = new Set<string>();
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim().toLowerCase();
    if (!line || line.startsWith('#')) {
      continue;
    }
    set.add(line);
  }
  return set;
}

function addProtocolIfMissing(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

/**
 * Extracts a normalized registrable domain using tldts and excludes shared
 * social/directory hosts from ownership and deduplication matching.
 */
export function normalizeRegistrableDomain(
  rawWebsite: string | null | undefined,
  denylist: ReadonlySet<string>,
): NormalizedDomainResult {
  const trimmed = rawWebsite?.trim();
  if (!trimmed) {
    return { registrableDomain: null, hostname: null, isDenylisted: false };
  }

  let candidateUrl: string;
  try {
    const parsedUrl = new URL(addProtocolIfMissing(trimmed));
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return { registrableDomain: null, hostname: null, isDenylisted: false };
    }
    candidateUrl = parsedUrl.hostname;
  } catch {
    return { registrableDomain: null, hostname: null, isDenylisted: false };
  }

  const parsed = parseDomain(candidateUrl, { allowPrivateDomains: true });
  const hostname = parsed.hostname?.toLowerCase() ?? null;
  const registrable = parsed.domain?.toLowerCase() ?? null;

  if (!hostname || !registrable || (!parsed.isIcann && !parsed.isPrivate)) {
    return { registrableDomain: null, hostname, isDenylisted: false };
  }

  const isDenylisted =
    denylist.has(registrable) ||
    denylist.has(hostname) ||
    Array.from(denylist).some((denied) => hostname.endsWith(`.${denied}`));

  if (isDenylisted) {
    return {
      registrableDomain: null,
      hostname,
      isDenylisted: true,
    };
  }

  return {
    registrableDomain: registrable,
    hostname,
    isDenylisted: false,
  };
}
