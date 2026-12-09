import { normalizeBusinessName } from '../normalize/name';

const COUNTRY_TLD_MAP: Record<string, readonly string[]> = {
  IN: ['.in', '.co.in', '.com'],
  GB: ['.co.uk', '.uk', '.com'],
  US: ['.com', '.org'],
};

/**
 * Generates deterministic, tightly bounded candidate domain guesses from a business name.
 * Used strictly as an opt-in candidate probe source (never assumed official without >= 60 scoring)
 * and never generates guessed email addresses.
 */
export function buildCandidateDomainProbes(
  displayName: string,
  countryCode: string | null,
  maxDomains = 6,
): Array<{ domain: string; url: string }> {
  const norm = normalizeBusinessName(displayName);
  if (!norm) return [];

  const tokens = norm.split(/\s+/).filter((t) => /^[a-z0-9]{2,}$/.test(t));
  if (tokens.length === 0) return [];

  const slugJoined = tokens.slice(0, 4).join('');
  const slugHyphen = tokens.slice(0, 4).join('-');
  const slugShort = tokens.length >= 2 ? tokens.slice(0, 2).join('') : '';

  const slugs = [...new Set([slugJoined, slugHyphen, slugShort].filter((s) => s.length >= 4 && s.length <= 42))];
  const tlds = COUNTRY_TLD_MAP[countryCode?.trim().toUpperCase() ?? 'IN'] ?? ['.com', '.in', '.org'];

  const results: Array<{ domain: string; url: string }> = [];
  const seen = new Set<string>();

  for (const slug of slugs) {
    for (const tld of tlds) {
      if (results.length >= maxDomains) {
        return results;
      }
      const domain = `${slug}${tld}`;
      if (!seen.has(domain)) {
        seen.add(domain);
        results.push({ domain, url: `https://${domain}` });
      }
    }
  }

  return results;
}
