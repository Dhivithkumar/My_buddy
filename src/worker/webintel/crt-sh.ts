import { normalizeBusinessName } from '../../core/normalize/name';
import { normalizeWebsiteUrl } from '../../core/webintel/url';
import type { CtCacheRepository } from '../../db/repo/ct-cache-repo';
import type { GlobalRateGovernor } from '../governor';

interface CrtShEntry {
  common_name?: string;
  name_value?: string;
}

export interface CtLookupResult {
  queryTerm: string;
  fromCache: boolean;
  domains: string[];
  error: string | null;
}

/**
 * Looks up Certificate Transparency log entries via crt.sh through the GlobalRateGovernor
 * (min >= 5s spacing, 60s 429 cooldown) with 7-day SQLite caching. Never treats results
 * as verified official websites without ownership scoring.
 */
export async function lookupCrtShCandidates(input: {
  businessDisplayName: string;
  denylist: ReadonlySet<string>;
  governor: GlobalRateGovernor;
  ctCacheRepo: CtCacheRepository;
  signal?: AbortSignal;
  maxDomains?: number;
}): Promise<CtLookupResult> {
  const norm = normalizeBusinessName(input.businessDisplayName);
  const compactTokens = norm
    .split(/\s+/)
    .filter((t) => /^[a-z0-9]{3,}$/.test(t))
    .slice(0, 3);

  if (compactTokens.length === 0) {
    return { queryTerm: '', fromCache: false, domains: [], error: null };
  }

  const queryTerm = `${compactTokens.join('')}%`;
  const cacheKey = `crtsh:${queryTerm}`;
  const cachedRaw = input.ctCacheRepo.getValid(cacheKey);

  let entries: CrtShEntry[] = [];
  let fromCache = false;

  if (cachedRaw !== null) {
    fromCache = true;
    try {
      const parsed = JSON.parse(cachedRaw) as unknown;
      entries = Array.isArray(parsed) ? (parsed as CrtShEntry[]) : [];
    } catch {
      entries = [];
    }
  } else {
    const url = `https://crt.sh/?q=${encodeURIComponent(queryTerm)}&output=json`;
    try {
      const rawJson = await input.governor.requestJson<unknown>({
        service: 'crt_sh',
        url,
        method: 'GET',
        signal: input.signal,
        maxRetries: 1,
        requireContactEmail: false,
      });
      entries = Array.isArray(rawJson) ? (rawJson as CrtShEntry[]) : [];
      input.ctCacheRepo.save(cacheKey, JSON.stringify(entries.slice(0, 80)));
    } catch (err) {
      return {
        queryTerm,
        fromCache: false,
        domains: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const maxDomains = input.maxDomains ?? 5;
  const candidateDomains = new Set<string>();

  for (const row of entries) {
    const names = [
      row.common_name ?? '',
      ...(row.name_value ? row.name_value.split(/\r?\n/) : []),
    ];
    for (const rawName of names) {
      const stripped = rawName.trim().toLowerCase().replace(/^\*\./, '');
      if (!stripped || stripped.includes('*')) continue;
      const normalized = normalizeWebsiteUrl(`https://${stripped}`, input.denylist);
      if (normalized && !normalized.isDenylisted && normalized.registrableDomain) {
        candidateDomains.add(normalized.registrableDomain);
        if (candidateDomains.size >= maxDomains) {
          return {
            queryTerm,
            fromCache,
            domains: [...candidateDomains],
            error: null,
          };
        }
      }
    }
  }

  return {
    queryTerm,
    fromCache,
    domains: [...candidateDomains],
    error: null,
  };
}
