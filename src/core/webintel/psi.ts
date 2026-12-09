import { z } from 'zod';
import { THIRTY_DAYS_MS } from './types';

export const PSI_API_ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
export const PSI_CACHE_TTL_MS = THIRTY_DAYS_MS;

export interface PsiParsedResult {
  requestedUrl: string;
  strategy: 'mobile';
  status: 'success' | 'failed' | 'rate_limited' | 'unavailable';
  performanceScore: number | null;
  metrics: {
    fcpMs: number | null;
    lcpMs: number | null;
    cls: number | null;
    tbtMs: number | null;
    speedIndexMs: number | null;
  };
  auditSnapshot: Record<string, unknown>;
  fetchedAt: string;
  expiresAt: string;
  errorMessage: string | null;
}

const PsiAuditItemSchema = z
  .object({
    numericValue: z.number().finite().optional(),
    displayValue: z.string().optional(),
  })
  .passthrough();

const PsiResponseSchema = z
  .object({
    analysisUTCTimestamp: z.string().optional(),
    lighthouseResult: z
      .object({
        finalUrl: z.string().optional(),
        lighthouseVersion: z.string().optional(),
        categories: z
          .object({
            performance: z
              .object({
                score: z.number().min(0).max(1).nullable().optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough()
          .optional(),
        audits: z.record(z.string(), PsiAuditItemSchema).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export function redactPsiKeyFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has('key')) {
      parsed.searchParams.set('key', '[redacted]');
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/([?&]key=)[^&]+/gi, '$1[redacted]');
  }
}

export function buildPsiRequestUrl(targetUrl: string, apiKey?: string | null): string {
  const url = new URL(PSI_API_ENDPOINT);
  url.searchParams.set('url', targetUrl);
  url.searchParams.set('strategy', 'mobile');
  url.searchParams.set('category', 'performance');
  const trimmedKey = apiKey?.trim();
  if (trimmedKey) {
    url.searchParams.set('key', trimmedKey);
  }
  return url.toString();
}

export function computePsiExpiresAt(fetchedAtIso: string): string {
  const ms = Date.parse(fetchedAtIso);
  const base = Number.isFinite(ms) ? ms : Date.now();
  return new Date(base + PSI_CACHE_TTL_MS).toISOString();
}

/**
 * Parses a PageSpeed Insights v5 API response cleanly.
 * Never converts failed, rate-limited, timeout, or malformed responses into a 0 score.
 */
export function parsePsiApiResponse(input: {
  httpStatus: number | null;
  rawBody: unknown;
  requestedUrl: string;
  errorMessage?: string | null;
  nowIso: string;
}): PsiParsedResult {
  const cleanRequestedUrl = redactPsiKeyFromUrl(input.requestedUrl);
  const emptyMetrics = {
    fcpMs: null,
    lcpMs: null,
    cls: null,
    tbtMs: null,
    speedIndexMs: null,
  };
  const expiresAt = computePsiExpiresAt(input.nowIso);

  if (input.httpStatus === 429) {
    return {
      requestedUrl: cleanRequestedUrl,
      strategy: 'mobile',
      status: 'rate_limited',
      performanceScore: null,
      metrics: emptyMetrics,
      auditSnapshot: { httpStatus: 429, error: 'Rate limited by PageSpeed Insights API' },
      fetchedAt: input.nowIso,
      expiresAt: new Date(Date.parse(input.nowIso) + 60 * 60 * 1000).toISOString(),
      errorMessage: 'PageSpeed Insights rate limit exceeded (HTTP 429). Retry later.',
    };
  }

  if (input.errorMessage || input.httpStatus === null || input.httpStatus < 200 || input.httpStatus >= 300) {
    const status =
      input.errorMessage?.toLowerCase().includes('no key') ||
      input.errorMessage?.toLowerCase().includes('unavailable')
        ? 'unavailable'
        : 'failed';
    return {
      requestedUrl: cleanRequestedUrl,
      strategy: 'mobile',
      status,
      performanceScore: null,
      metrics: emptyMetrics,
      auditSnapshot: {
        httpStatus: input.httpStatus,
        error: input.errorMessage ?? `HTTP ${String(input.httpStatus)}`,
      },
      fetchedAt: input.nowIso,
      expiresAt: new Date(Date.parse(input.nowIso) + 60 * 60 * 1000).toISOString(),
      errorMessage:
        input.errorMessage ??
        `PageSpeed Insights request failed (HTTP ${String(input.httpStatus ?? 'network')}).`,
    };
  }

  const parsed = PsiResponseSchema.safeParse(input.rawBody);
  if (!parsed.success || !parsed.data.lighthouseResult) {
    return {
      requestedUrl: cleanRequestedUrl,
      strategy: 'mobile',
      status: 'failed',
      performanceScore: null,
      metrics: emptyMetrics,
      auditSnapshot: { error: 'Malformed PageSpeed Insights response payload' },
      fetchedAt: input.nowIso,
      expiresAt: new Date(Date.parse(input.nowIso) + 60 * 60 * 1000).toISOString(),
      errorMessage: 'Malformed PageSpeed Insights response.',
    };
  }

  const lh = parsed.data.lighthouseResult;
  const rawScore = lh.categories?.performance?.score;
  const performanceScore =
    typeof rawScore === 'number' && Number.isFinite(rawScore)
      ? Math.round(rawScore * 100)
      : null;

  if (performanceScore === null) {
    return {
      requestedUrl: cleanRequestedUrl,
      strategy: 'mobile',
      status: 'failed',
      performanceScore: null,
      metrics: emptyMetrics,
      auditSnapshot: { error: 'Lighthouse performance score missing from response' },
      fetchedAt: input.nowIso,
      expiresAt: new Date(Date.parse(input.nowIso) + 60 * 60 * 1000).toISOString(),
      errorMessage: 'PageSpeed Insights returned no numeric performance score.',
    };
  }

  const audits = lh.audits ?? {};
  const metricNum = (key: string): number | null => {
    const val = audits[key]?.numericValue;
    return typeof val === 'number' && Number.isFinite(val) ? Math.round(val * 100) / 100 : null;
  };

  const metrics = {
    fcpMs: metricNum('first-contentful-paint'),
    lcpMs: metricNum('largest-contentful-paint'),
    cls: metricNum('cumulative-layout-shift'),
    tbtMs: metricNum('total-blocking-time'),
    speedIndexMs: metricNum('speed-index'),
  };

  return {
    requestedUrl: cleanRequestedUrl,
    strategy: 'mobile',
    status: 'success',
    performanceScore,
    metrics,
    auditSnapshot: {
      finalUrl: lh.finalUrl ?? cleanRequestedUrl,
      lighthouseVersion: lh.lighthouseVersion ?? null,
      analysisUTCTimestamp: parsed.data.analysisUTCTimestamp ?? input.nowIso,
      performanceScore,
      metrics,
    },
    fetchedAt: input.nowIso,
    expiresAt,
    errorMessage: null,
  };
}
