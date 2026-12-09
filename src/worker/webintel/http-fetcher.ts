import type { LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici';
import { runWebsiteDetectors } from '../../core/webintel/detectors';
import { extractHtmlSignals, mergeHtmlSignals } from '../../core/webintel/html-signals';
import {
  isPathAllowedByRobots,
  parseRobotsTxt,
  type ParsedRobotsTxt,
} from '../../core/webintel/robots';
import { validateTargetUrlSyntaxAndHost } from '../../core/webintel/ssrf';
import type {
  FetchCheckObservation,
  HtmlSignals,
  HttpFailureCategory,
} from '../../core/webintel/types';
import { isDomainDenylisted } from '../../core/webintel/url';
import type { WebsiteDetectorsBundleDto } from '../../shared/types';
import type { GlobalRateGovernor } from '../governor';
import {
  defaultDnsAndTlsAdapter,
  type DnsAndTlsAdapter,
  type PublicIpResolutionResult,
} from './dns-tls';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_ROBOTS_BYTES = 256 * 1024;
const MAX_SUBPAGES = 3;

export interface SafeWebsiteFetchOptions {
  denylist: ReadonlySet<string>;
  governor?: GlobalRateGovernor;
  dnsTlsAdapter?: DnsAndTlsAdapter;
  dispatcherFactory?: (pinned: PublicIpResolutionResult) => Dispatcher;
  sharedDispatcher?: Dispatcher;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface SafeWebsiteFetchResult {
  observation: FetchCheckObservation;
  signals: HtmlSignals | null;
  detectors: WebsiteDetectorsBundleDto | null;
  fetchedSubpages: Array<{ url: string; status: number }>;
  redirectedToDenylistedUrl: string | null;
  robotsDisallowedPaths: string[];
}

function createPinnedAgent(resolution: PublicIpResolutionResult): Agent {
  const first = resolution.addresses[0]!;
  const customLookup: LookupFunction = (_hostname, options, callback) => {
    if (typeof options === 'object' && options?.all) {
      callback(
        null,
        resolution.addresses.map((a) => ({ address: a.address, family: a.family })),
      );
      return;
    }
    callback(null, first.address, first.family);
  };

  return new Agent({
    connect: {
      lookup: customLookup,
    },
  });
}

async function readBoundedText(
  response: Awaited<ReturnType<typeof undiciFetch>>,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) {
    return { text: '', truncated: false };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      if (received + value.byteLength > maxBytes) {
        const remaining = maxBytes - received;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          received += remaining;
        }
        truncated = true;
        reader.releaseLock();
        void response.body.cancel().catch(() => undefined);
        return {
          text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'),
          truncated,
        };
      }

      chunks.push(value);
      received += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return {
    text: merged.toString('utf8'),
    truncated,
  };
}

function classifyFetchException(err: unknown): {
  category: HttpFailureCategory;
  isTargetFailure: boolean;
  message: string;
} {
  const e = err instanceof Error ? err : new Error(String(err));
  const cause = (e as Error & { cause?: NodeJS.ErrnoException }).cause;
  const code = cause?.code ?? (e as NodeJS.ErrnoException).code ?? '';
  const msg = cause?.message ? `${e.message}: ${cause.message}` : e.message;

  if (e.name === 'AbortError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
    return { category: 'connect_timeout', isTargetFailure: true, message: msg };
  }
  if (
    code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
    code === 'CERT_HAS_EXPIRED' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    msg.toLowerCase().includes('tls') ||
    msg.toLowerCase().includes('ssl')
  ) {
    return { category: 'tls_error', isTargetFailure: true, message: msg };
  }
  if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH' || code === 'EAI_AGAIN') {
    return { category: 'local_network_offline', isTargetFailure: false, message: msg };
  }
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') {
    return { category: 'connect_refused', isTargetFailure: true, message: msg };
  }
  if (code === 'ENOTFOUND' || code === 'NXDOMAIN') {
    return { category: 'dns_nxdomain', isTargetFailure: true, message: msg };
  }

  return { category: 'unknown_error', isTargetFailure: false, message: msg };
}

interface HopRequestOutcome {
  ok: true;
  response: Awaited<ReturnType<typeof undiciFetch>>;
  finalUrl: string;
  redirects: string[];
  resolvedIps: PublicIpResolutionResult;
  redirectedToDenylistedUrl: string | null;
}

interface HopFailureOutcome {
  ok: false;
  finalUrl: string | null;
  redirects: string[];
  failureCategory: HttpFailureCategory;
  isTargetFailure: boolean;
  errorMessage: string;
  redirectedToDenylistedUrl: string | null;
}

async function performManualRedirectRequest(input: {
  initialUrl: string;
  method: 'HEAD' | 'GET';
  userAgent: string;
  timeoutMs: number;
  denylist: ReadonlySet<string>;
  dnsTls: DnsAndTlsAdapter;
  sharedDispatcher?: Dispatcher;
  dispatcherFactory?: (pinned: PublicIpResolutionResult) => Dispatcher;
  signal?: AbortSignal;
}): Promise<HopRequestOutcome | HopFailureOutcome> {
  let currentUrl = input.initialUrl;
  const redirects: string[] = [];

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const syntax = validateTargetUrlSyntaxAndHost(currentUrl);
    if (!syntax.safe || !syntax.parsedUrl) {
      return {
        ok: false,
        finalUrl: currentUrl,
        redirects,
        failureCategory: 'ssrf_blocked',
        isTargetFailure: false,
        errorMessage: syntax.reason ?? 'Unsafe target URL',
        redirectedToDenylistedUrl: null,
      };
    }

    const hostname = syntax.parsedUrl.hostname.toLowerCase();
    if (isDomainDenylisted(hostname, null, input.denylist)) {
      return {
        ok: false,
        finalUrl: currentUrl,
        redirects,
        failureCategory: 'http_4xx',
        isTargetFailure: false,
        errorMessage: `Redirected onto denylisted host: ${hostname}`,
        redirectedToDenylistedUrl: currentUrl,
      };
    }

    const ipRes = await input.dnsTls.resolvePublicIps(hostname);
    if (!ipRes.ok) {
      return {
        ok: false,
        finalUrl: currentUrl,
        redirects,
        failureCategory: ipRes.failureCategory ?? 'ssrf_blocked',
        isTargetFailure:
          ipRes.failureCategory === 'dns_nxdomain' || ipRes.failureCategory === 'dns_timeout',
        errorMessage: ipRes.reason ?? 'DNS/SSRF check rejected host',
        redirectedToDenylistedUrl: null,
      };
    }

    const ownedAgent =
      !input.sharedDispatcher && !input.dispatcherFactory
        ? createPinnedAgent(ipRes)
        : null;
    const dispatcher =
      input.sharedDispatcher ?? input.dispatcherFactory?.(ipRes) ?? ownedAgent!;

    const timeoutController = new AbortController();
    const timer = setTimeout(() => {
      timeoutController.abort(new Error(`HTTP timeout after ${input.timeoutMs} ms`));
    }, input.timeoutMs);
    const onParentAbort = () => timeoutController.abort(new Error('Cancelled'));
    input.signal?.addEventListener('abort', onParentAbort, { once: true });

    let response: Awaited<ReturnType<typeof undiciFetch>>;
    try {
      response = await undiciFetch(currentUrl, {
        method: input.method,
        headers: {
          'User-Agent': input.userAgent,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.5',
        },
        redirect: 'manual',
        dispatcher,
        signal: timeoutController.signal,
      });
    } catch (err) {
      const classified = classifyFetchException(err);
      return {
        ok: false,
        finalUrl: currentUrl,
        redirects,
        failureCategory: classified.category,
        isTargetFailure: classified.isTargetFailure,
        errorMessage: classified.message,
        redirectedToDenylistedUrl: null,
      };
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onParentAbort);
      if (ownedAgent) {
        void ownedAgent.close().catch(() => undefined);
      }
    }

    const isRedirect = response.status >= 300 && response.status < 400;
    const location = response.headers.get('location');
    if (isRedirect && location) {
      await response.body?.cancel().catch(() => undefined);
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        return {
          ok: false,
          finalUrl: currentUrl,
          redirects,
          failureCategory: 'http_4xx',
          isTargetFailure: false,
          errorMessage: `Malformed redirect Location header: ${location}`,
          redirectedToDenylistedUrl: null,
        };
      }
      redirects.push(nextUrl);
      if (hop === MAX_REDIRECTS) {
        return {
          ok: false,
          finalUrl: nextUrl,
          redirects,
          failureCategory: 'http_4xx',
          isTargetFailure: true,
          errorMessage: `Exceeded max redirect limit (${MAX_REDIRECTS})`,
          redirectedToDenylistedUrl: null,
        };
      }
      currentUrl = nextUrl;
      continue;
    }

    return {
      ok: true,
      response,
      finalUrl: currentUrl,
      redirects,
      resolvedIps: ipRes,
      redirectedToDenylistedUrl: null,
    };
  }

  return {
    ok: false,
    finalUrl: currentUrl,
    redirects,
    failureCategory: 'unknown_error',
    isTargetFailure: false,
    errorMessage: 'Unexpected redirect termination',
    redirectedToDenylistedUrl: null,
  };
}

/**
 * Performs SSRF-safe, robots-compliant HEAD->GET fetching on a candidate website
 * using global rate governance (global <= 4, per-host <= 1, >= 1s spacing),
 * strict 10s timeout, <= 5 manual redirects, and 2 MB body streaming cap.
 */
export async function fetchWebsiteSafely(
  candidateUrl: string,
  options: SafeWebsiteFetchOptions,
): Promise<SafeWebsiteFetchResult> {
  const startMs = Date.now();
  const dnsTls = options.dnsTlsAdapter ?? defaultDnsAndTlsAdapter;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const initialSyntax = validateTargetUrlSyntaxAndHost(candidateUrl);
  if (!initialSyntax.safe || !initialSyntax.parsedUrl) {
    return {
      observation: {
        requestedUrl: candidateUrl,
        finalUrl: null,
        status: null,
        https: candidateUrl.toLowerCase().startsWith('https://'),
        redirects: [],
        fetchMs: Date.now() - startMs,
        truncatedBody: false,
        failureCategory: 'ssrf_blocked',
        errorMessage: initialSyntax.reason ?? 'Blocked unsafe candidate URL',
        lastModifiedHeader: null,
        dns: {
          checked: false,
          hasAddressRecords: false,
          aRecords: [],
          aaaaRecords: [],
          mxHosts: [],
          hasValidMx: false,
          hasNullMx: false,
        },
        tls: null,
        isTargetFailure: false,
      },
      signals: null,
      detectors: null,
      fetchedSubpages: [],
      redirectedToDenylistedUrl: null,
      robotsDisallowedPaths: [],
    };
  }

  const initialHost = initialSyntax.parsedUrl.hostname.toLowerCase();

  const runGoverned = async <T>(
    hostname: string,
    fn: (ua: string) => Promise<T>,
  ): Promise<T> => {
    if (options.governor) {
      return options.governor.runForHost(hostname, options.signal, fn);
    }
    return fn('MyBuddyAI/0.3.0 (local-desktop)');
  };

  // DNS observation runs first via pure Node DNS
  const dnsObservation = await dnsTls.inspectDomainDns(initialHost);

  // Step 1: HEAD probe followed by GET on final URL (or fallback directly to GET if HEAD rejects)
  const headOutcome = await runGoverned(initialHost, (userAgent) =>
    performManualRedirectRequest({
      initialUrl: candidateUrl,
      method: 'HEAD',
      userAgent,
      timeoutMs,
      denylist: options.denylist,
      dnsTls,
      sharedDispatcher: options.sharedDispatcher,
      dispatcherFactory: options.dispatcherFactory,
      signal: options.signal,
    }),
  );

  let getTargetUrl = candidateUrl;
  let initialRedirects: string[] = [];

  if (headOutcome.ok) {
    await headOutcome.response.body?.cancel().catch(() => undefined);
    getTargetUrl = headOutcome.finalUrl;
    initialRedirects = headOutcome.redirects;
  } else if (
    headOutcome.failureCategory === 'ssrf_blocked' ||
    headOutcome.redirectedToDenylistedUrl !== null ||
    headOutcome.failureCategory === 'dns_nxdomain' ||
    headOutcome.failureCategory === 'local_network_offline' ||
    headOutcome.failureCategory === 'tls_error'
  ) {
    const finalUrl = headOutcome.finalUrl ?? candidateUrl;
    const finalParsedHttps = finalUrl.startsWith('https://');
    let tlsObs = null;
    if (finalParsedHttps && headOutcome.failureCategory === 'tls_error') {
      let tlsHost = initialHost;
      try {
        tlsHost = new URL(finalUrl).hostname.toLowerCase();
      } catch {
        tlsHost = initialHost;
      }
      tlsObs = await dnsTls.inspectTls(tlsHost);
    }

    return {
      observation: {
        requestedUrl: candidateUrl,
        finalUrl: headOutcome.finalUrl,
        status: null,
        https: finalParsedHttps,
        redirects: headOutcome.redirects,
        fetchMs: Date.now() - startMs,
        truncatedBody: false,
        failureCategory: headOutcome.failureCategory,
        errorMessage: headOutcome.errorMessage,
        lastModifiedHeader: null,
        dns: dnsObservation,
        tls: tlsObs,
        isTargetFailure: headOutcome.isTargetFailure,
      },
      signals: null,
      detectors: null,
      fetchedSubpages: [],
      redirectedToDenylistedUrl: headOutcome.redirectedToDenylistedUrl,
      robotsDisallowedPaths: [],
    };
  }

  const getHost = new URL(getTargetUrl).hostname.toLowerCase();
  const getOutcome = await runGoverned(getHost, (userAgent) =>
    performManualRedirectRequest({
      initialUrl: getTargetUrl,
      method: 'GET',
      userAgent,
      timeoutMs,
      denylist: options.denylist,
      dnsTls,
      sharedDispatcher: options.sharedDispatcher,
      dispatcherFactory: options.dispatcherFactory,
      signal: options.signal,
    }),
  );

  const combinedRedirects = [
    ...new Set([...initialRedirects, ...getOutcome.redirects]),
  ];

  if (!getOutcome.ok) {
    const finalUrl = getOutcome.finalUrl ?? getTargetUrl;
    const isHttps = finalUrl.startsWith('https://');
    const tlsObs =
      isHttps && getOutcome.failureCategory === 'tls_error'
        ? await dnsTls.inspectTls(new URL(finalUrl).hostname)
        : null;

    return {
      observation: {
        requestedUrl: candidateUrl,
        finalUrl,
        status: null,
        https: isHttps,
        redirects: combinedRedirects,
        fetchMs: Date.now() - startMs,
        truncatedBody: false,
        failureCategory: getOutcome.failureCategory,
        errorMessage: getOutcome.errorMessage,
        lastModifiedHeader: null,
        dns: dnsObservation,
        tls: tlsObs,
        isTargetFailure: getOutcome.isTargetFailure,
      },
      signals: null,
      detectors: null,
      fetchedSubpages: [],
      redirectedToDenylistedUrl: getOutcome.redirectedToDenylistedUrl,
      robotsDisallowedPaths: [],
    };
  }

  const finalParsed = new URL(getOutcome.finalUrl);
  const isHttps = finalParsed.protocol === 'https:';
  const lastModifiedHeader = getOutcome.response.headers.get('last-modified');
  const status = getOutcome.response.status;

  if (status >= 500) {
    await getOutcome.response.body?.cancel().catch(() => undefined);
    const tlsObs = isHttps
      ? await dnsTls.inspectTls(finalParsed.hostname, getOutcome.resolvedIps.addresses[0]?.address)
      : null;

    return {
      observation: {
        requestedUrl: candidateUrl,
        finalUrl: getOutcome.finalUrl,
        status,
        https: isHttps,
        redirects: combinedRedirects,
        fetchMs: Date.now() - startMs,
        truncatedBody: false,
        failureCategory: 'http_5xx',
        errorMessage: `Target returned HTTP ${status}`,
        lastModifiedHeader,
        dns: dnsObservation,
        tls: tlsObs,
        isTargetFailure: true,
      },
      signals: null,
      detectors: null,
      fetchedSubpages: [],
      redirectedToDenylistedUrl: null,
      robotsDisallowedPaths: [],
    };
  }

  if (status >= 400) {
    const isWafOrRateLimitBlock = status === 403 || status === 429;
    await getOutcome.response.body?.cancel().catch(() => undefined);
    return {
      observation: {
        requestedUrl: candidateUrl,
        finalUrl: getOutcome.finalUrl,
        status,
        https: isHttps,
        redirects: combinedRedirects,
        fetchMs: Date.now() - startMs,
        truncatedBody: false,
        failureCategory: 'http_4xx',
        errorMessage: isWafOrRateLimitBlock
          ? `Target blocked/rate-limited request with HTTP ${status}`
          : `Target returned HTTP ${status}`,
        lastModifiedHeader,
        dns: dnsObservation,
        tls: null,
        isTargetFailure: isWafOrRateLimitBlock,
      },
      signals: null,
      detectors: null,
      fetchedSubpages: [],
      redirectedToDenylistedUrl: null,
      robotsDisallowedPaths: [],
    };
  }

  const responseHeaders: Record<string, string | string[] | undefined> = {};
  for (const [hdrKey, hdrVal] of getOutcome.response.headers.entries()) {
    responseHeaders[hdrKey.toLowerCase()] = hdrVal;
  }

  const { text: htmlBody, truncated } = await readBoundedText(getOutcome.response, MAX_BODY_BYTES);
  const tlsObs = isHttps
    ? await dnsTls.inspectTls(finalParsed.hostname, getOutcome.resolvedIps.addresses[0]?.address)
    : null;

  const primarySignals = extractHtmlSignals(htmlBody, getOutcome.finalUrl, lastModifiedHeader);

  // Check robots.txt ONLY before following up to 2 discovered contact/about links
  const subpageSignals: HtmlSignals[] = [];
  const fetchedSubpages: Array<{ url: string; status: number }> = [];
  const robotsDisallowedPaths: string[] = [];

  if (primarySignals.contactLinks.length > 0) {
    let parsedRobots: ParsedRobotsTxt | null = null;
    const robotsUrl = `${finalParsed.origin}/robots.txt`;

    const robotsOutcome = await runGoverned(finalParsed.hostname, (userAgent) =>
      performManualRedirectRequest({
        initialUrl: robotsUrl,
        method: 'GET',
        userAgent,
        timeoutMs: Math.min(5000, timeoutMs),
        denylist: options.denylist,
        dnsTls,
        sharedDispatcher: options.sharedDispatcher,
        dispatcherFactory: options.dispatcherFactory,
        signal: options.signal,
      }),
    );

    if (robotsOutcome.ok) {
      if (robotsOutcome.response.status >= 200 && robotsOutcome.response.status < 300) {
        const robotsText = await readBoundedText(robotsOutcome.response, MAX_ROBOTS_BYTES);
        parsedRobots = parseRobotsTxt(robotsText.text);
      } else {
        await robotsOutcome.response.body?.cancel().catch(() => undefined);
      }
    }

    const candidatesToVisit = primarySignals.contactLinks
      .filter((u) => u !== getOutcome.finalUrl)
      .slice(0, MAX_SUBPAGES * 2);

    for (const subUrl of candidatesToVisit) {
      if (fetchedSubpages.length >= MAX_SUBPAGES) break;

      const subParsed = new URL(subUrl);
      const pathWithQuery = `${subParsed.pathname}${subParsed.search}`;
      if (!isPathAllowedByRobots(parsedRobots, pathWithQuery)) {
        robotsDisallowedPaths.push(pathWithQuery);
        continue;
      }

      const subOutcome = await runGoverned(subParsed.hostname.toLowerCase(), (userAgent) =>
        performManualRedirectRequest({
          initialUrl: subUrl,
          method: 'GET',
          userAgent,
          timeoutMs,
          denylist: options.denylist,
          dnsTls,
          sharedDispatcher: options.sharedDispatcher,
          dispatcherFactory: options.dispatcherFactory,
          signal: options.signal,
        }),
      );

      if (!subOutcome.ok) {
        continue;
      }

      const subStatus = subOutcome.response.status;
      if (subStatus >= 200 && subStatus < 300) {
        const subHtml = await readBoundedText(subOutcome.response, MAX_BODY_BYTES);
        subpageSignals.push(
          extractHtmlSignals(
            subHtml.text,
            subOutcome.finalUrl,
            subOutcome.response.headers.get('last-modified'),
          ),
        );
        fetchedSubpages.push({ url: subOutcome.finalUrl, status: subStatus });
      } else {
        await subOutcome.response.body?.cancel().catch(() => undefined);
      }
    }
  }

  const mergedSignals = mergeHtmlSignals(primarySignals, subpageSignals);
  const detectors = runWebsiteDetectors({
    html: htmlBody,
    sourceUrl: getOutcome.finalUrl,
    observedAt: new Date().toISOString(),
    headers: responseHeaders,
    visibleTextLength: mergedSignals.visibleTextLength,
    needsJsRender: mergedSignals.needsJsRender,
  });

  return {
    observation: {
      requestedUrl: candidateUrl,
      finalUrl: getOutcome.finalUrl,
      status,
      https: isHttps,
      redirects: combinedRedirects,
      fetchMs: Date.now() - startMs,
      truncatedBody: truncated,
      failureCategory: null,
      errorMessage: null,
      lastModifiedHeader,
      dns: dnsObservation,
      tls: tlsObs,
      isTargetFailure: false,
    },
    signals: mergedSignals,
    detectors,
    fetchedSubpages,
    redirectedToDenylistedUrl: null,
    robotsDisallowedPaths,
  };
}
