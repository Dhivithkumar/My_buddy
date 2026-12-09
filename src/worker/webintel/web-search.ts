import { load as loadHtml } from 'cheerio';
import { normalizeEmailAddresses } from '../../core/contacts/normalize';
import { normalizeBusinessName } from '../../core/normalize/name';
import { normalizeWebsiteUrl } from '../../core/webintel/url';
import type { GlobalRateGovernor } from '../governor';

const DUCKDUCKGO_HTML_URL = 'https://html.duckduckgo.com/html/';
const DEFAULT_SEARCH_TIMEOUT_MS = 8_000;
const REALISTIC_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const EMAIL_CANDIDATE_RE =
  /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/gi;

const SNIPPET_URL_OR_DOMAIN_RE =
  /(?:https?:\/\/[^\s<>"'()]+|(?:www\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?:\/[^\s<>"'()]*)?)/gi;

const STATIC_OR_CODE_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mjs|cjs|ts|tsx|jsx|woff2?|ttf|eot|pdf|zip|rar|mp4|mp3|avi|mov|doc|docx|xls|xlsx|ppt|pptx|csv|json|xml|txt|md)$/i;

const BOT_CHALLENGE_MARKERS = [
  'anomaly-modal',
  'g-recaptcha',
  'h-captcha',
  'cf-turnstile',
  'challenge-form',
  'please complete the captcha',
  'unusual traffic from your computer',
];

export interface WebSearchInput {
  businessName: string;
  city?: string | null;
  country?: string | null;
  primaryPhoneE164?: string | null;
  denylist: ReadonlySet<string>;
  governor?: GlobalRateGovernor;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxResults?: number;
}

export interface WebSearchOrganicResult {
  url: string;
  domain: string;
  title: string;
  snippet: string;
  isDenylisted: boolean;
  isStrongCandidate: boolean;
  strongMatchReasons: string[];
}

export interface WebSearchCandidateUrl {
  url: string;
  domain: string;
  title: string;
  snippet: string;
  isStrongCandidate: boolean;
  strongMatchReasons: string[];
}

export interface WebSearchSnippetEmail {
  email: string;
  emailNorm: string;
  domain: string | null;
  sourceUrl: string;
}

export interface WebSearchResult {
  query: string;
  results: WebSearchOrganicResult[];
  candidateUrls: WebSearchCandidateUrl[];
  emails: WebSearchSnippetEmail[];
  error: string | null;
  blockedByBotCheck: boolean;
}

function emptySearchResult(
  query: string,
  error: string | null = null,
  blockedByBotCheck = false,
): WebSearchResult {
  return {
    query,
    results: [],
    candidateUrls: [],
    emails: [],
    error,
    blockedByBotCheck,
  };
}

function containsBotChallenge(html: string): boolean {
  const lower = html.toLowerCase();
  return BOT_CHALLENGE_MARKERS.some((marker) => lower.includes(marker));
}

function unwrapDuckDuckGoHref(rawHref: string | undefined): string | null {
  const trimmed = rawHref?.trim();
  if (!trimmed) {
    return null;
  }

  let candidate = trimmed;
  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (candidate.startsWith('/')) {
    candidate = `https://html.duckduckgo.com${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.hostname.endsWith('duckduckgo.com')) {
      const uddg = parsed.searchParams.get('uddg');
      if (uddg) {
        return uddg;
      }
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function evaluateStrongMatchReasons(
  title: string,
  snippet: string,
  context: {
    businessName: string;
    city?: string | null;
    primaryPhoneE164?: string | null;
  },
): string[] {
  const reasons: string[] = [];
  const combined = `${title} ${snippet}`;
  const combinedLower = combined.toLowerCase();

  if (context.primaryPhoneE164) {
    const targetDigits = context.primaryPhoneE164.replace(/\D/g, '');
    const tailDigits = targetDigits.length >= 8 ? targetDigits.slice(-8) : targetDigits;
    if (tailDigits.length >= 7) {
      const textDigits = combined.replace(/\D/g, '');
      if (textDigits.includes(tailDigits)) {
        reasons.push('phone_match');
      }
    }
  }

  const cityClean = context.city?.trim().toLowerCase() ?? '';
  if (cityClean.length >= 3 && combinedLower.includes(cityClean)) {
    reasons.push('city_match');
  }

  const normBiz = normalizeBusinessName(context.businessName);
  const bizTokens = normBiz.split(/\s+/).filter((t) => t.length >= 3);
  if (bizTokens.length > 0) {
    const normCombined = normalizeBusinessName(combined);
    const matchedCount = bizTokens.filter((token) => normCombined.includes(token)).length;
    const requiredMatches = bizTokens.length >= 2 ? 2 : 1;
    if (matchedCount >= requiredMatches) {
      reasons.push('business_name_match');
    }
  }

  return reasons;
}

function extractEmailsFromText(
  text: string,
  sourceUrl: string,
  seenEmails: Set<string>,
  out: WebSearchSnippetEmail[],
): void {
  const matches = text.match(EMAIL_CANDIDATE_RE);
  if (!matches) {
    return;
  }

  for (const rawMatch of matches) {
    for (const norm of normalizeEmailAddresses(rawMatch)) {
      if (norm.valid && norm.emailNorm && !seenEmails.has(norm.emailNorm)) {
        seenEmails.add(norm.emailNorm);
        out.push({
          email: norm.email,
          emailNorm: norm.emailNorm,
          domain: norm.domain,
          sourceUrl,
        });
      }
    }
  }
}

/**
 * Extracts external non-denylisted website URLs or bare domains mentioned inside
 * social/directory titles and snippets so hidden websites linked in bios are caught.
 */
function extractExternalCandidatesFromSnippet(
  title: string,
  snippet: string,
  context: {
    businessName: string;
    city?: string | null;
    primaryPhoneE164?: string | null;
    denylist: ReadonlySet<string>;
  },
  seenDomains: Set<string>,
  candidateUrls: WebSearchCandidateUrl[],
): void {
  // Mask email addresses first so email domains are not mistaken for standalone website URLs
  const textWithoutEmails = `${title} ${snippet}`.replace(EMAIL_CANDIDATE_RE, ' ');
  const matches = textWithoutEmails.match(SNIPPET_URL_OR_DOMAIN_RE);
  if (!matches) {
    return;
  }

  const snippetMatchReasons = evaluateStrongMatchReasons(title, snippet, context);

  for (const rawMatch of matches) {
    const cleaned = rawMatch.replace(/[.,;:!?)\]}]+$/g, '').replace(/^[(\[{]+/g, '');
    if (!cleaned) {
      continue;
    }
    if (!/^https?:\/\//i.test(cleaned) && STATIC_OR_CODE_EXT_RE.test(cleaned)) {
      continue;
    }

    const candidateNorm = normalizeWebsiteUrl(cleaned, context.denylist);
    if (!candidateNorm || !candidateNorm.registrableDomain || candidateNorm.isDenylisted) {
      continue;
    }
    if (seenDomains.has(candidateNorm.registrableDomain)) {
      continue;
    }

    seenDomains.add(candidateNorm.registrableDomain);
    const strongMatchReasons = Array.from(new Set(['social_snippet_link', ...snippetMatchReasons]));
    candidateUrls.push({
      url: candidateNorm.normalizedUrl,
      domain: candidateNorm.registrableDomain,
      title,
      snippet,
      isStrongCandidate: true,
      strongMatchReasons,
    });
  }
}

/**
 * Parses DuckDuckGo HTML organic search results, filtering candidate website URLs
 * against the denylist and extracting valid email addresses from titles/snippets.
 */
export function parseDuckDuckGoHtml(
  html: string,
  context: {
    businessName: string;
    city?: string | null;
    primaryPhoneE164?: string | null;
    denylist: ReadonlySet<string>;
    maxResults?: number;
  },
): {
  results: WebSearchOrganicResult[];
  candidateUrls: WebSearchCandidateUrl[];
  emails: WebSearchSnippetEmail[];
  blockedByBotCheck: boolean;
} {
  if (!html || containsBotChallenge(html)) {
    return {
      results: [],
      candidateUrls: [],
      emails: [],
      blockedByBotCheck: Boolean(html),
    };
  }

  const $ = loadHtml(html);
  const maxResults = context.maxResults ?? 8;
  const results: WebSearchOrganicResult[] = [];
  const candidateUrls: WebSearchCandidateUrl[] = [];
  const seenDomains = new Set<string>();
  const emails: WebSearchSnippetEmail[] = [];
  const seenEmails = new Set<string>();

  $('.result').each((_, el) => {
    if (results.length >= maxResults) {
      return false;
    }

    const node = $(el);
    if (node.hasClass('result--ad')) {
      return undefined;
    }

    const titleAnchor = node.find('a.result__a').first();
    const title = titleAnchor.text().replace(/\s+/g, ' ').trim();
    const snippet = node.find('.result__snippet').first().text().replace(/\s+/g, ' ').trim();
    const displayUrl = node.find('a.result__url, .result__url').first().text().trim();

    const rawUrl = unwrapDuckDuckGoHref(titleAnchor.attr('href')) ?? (displayUrl || null);
    if (!rawUrl) {
      return undefined;
    }

    const normalized = normalizeWebsiteUrl(rawUrl, context.denylist);
    if (!normalized || !normalized.registrableDomain) {
      return undefined;
    }

    extractEmailsFromText(`${title} ${snippet}`, normalized.normalizedUrl, seenEmails, emails);

    const strongMatchReasons = normalized.isDenylisted
      ? []
      : evaluateStrongMatchReasons(title, snippet, context);
    const isStrongCandidate = strongMatchReasons.length > 0;

    const organic: WebSearchOrganicResult = {
      url: normalized.normalizedUrl,
      domain: normalized.registrableDomain,
      title,
      snippet,
      isDenylisted: normalized.isDenylisted,
      isStrongCandidate,
      strongMatchReasons,
    };
    results.push(organic);

    if (!normalized.isDenylisted && !seenDomains.has(normalized.registrableDomain)) {
      seenDomains.add(normalized.registrableDomain);
      candidateUrls.push({
        url: normalized.normalizedUrl,
        domain: normalized.registrableDomain,
        title,
        snippet,
        isStrongCandidate,
        strongMatchReasons,
      });
    } else if (normalized.isDenylisted) {
      extractExternalCandidatesFromSnippet(title, snippet, context, seenDomains, candidateUrls);
    }

    return undefined;
  });

  return {
    results,
    candidateUrls,
    emails,
    blockedByBotCheck: false,
  };
}

/**
 * Queries DuckDuckGo HTML politely with a realistic User-Agent and timeout,
 * returning empty results gracefully on HTTP errors, 429s, or CAPTCHA challenges
 * without ever attempting to bypass bot checks.
 */
export async function searchBusinessWebPresence(input: WebSearchInput): Promise<WebSearchResult> {
  const queryParts = [
    input.businessName.trim(),
    input.city?.trim() ?? '',
    input.country?.trim() ?? '',
  ].filter(Boolean);

  if (queryParts.length === 0) {
    return emptySearchResult('');
  }

  const query = queryParts.join(' ');
  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return emptySearchResult(query, 'fetch unavailable');
  }

  const searchUrl = `${DUCKDUCKGO_HTML_URL}?q=${encodeURIComponent(query)}`;
  const timeoutMs = input.timeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS;

  const runFetch = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onCallerAbort = () => controller.abort();
    input.signal?.addEventListener('abort', onCallerAbort, { once: true });

    try {
      return await fetchFn(searchUrl, {
        method: 'GET',
        headers: {
          'User-Agent': REALISTIC_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onCallerAbort);
    }
  };

  try {
    const response = input.governor
      ? await input.governor.runForHost('html.duckduckgo.com', input.signal, runFetch)
      : await runFetch();

    if (!response.ok) {
      const blocked = response.status === 403 || response.status === 429;
      return emptySearchResult(
        query,
        `Search HTTP ${response.status}`,
        blocked,
      );
    }

    const html = await response.text();
    const parsed = parseDuckDuckGoHtml(html, {
      businessName: input.businessName,
      city: input.city,
      primaryPhoneE164: input.primaryPhoneE164,
      denylist: input.denylist,
      maxResults: input.maxResults,
    });

    if (parsed.blockedByBotCheck) {
      return emptySearchResult(query, 'Search blocked by anti-bot challenge', true);
    }

    return {
      query,
      results: parsed.results,
      candidateUrls: parsed.candidateUrls,
      emails: parsed.emails,
      error: null,
      blockedByBotCheck: false,
    };
  } catch (err) {
    return emptySearchResult(query, err instanceof Error ? err.message : String(err), false);
  }
}
