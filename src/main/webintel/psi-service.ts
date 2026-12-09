import { nowIsoUtc } from '../../core/ids';
import {
  buildPsiRequestUrl,
  parsePsiApiResponse,
  redactPsiKeyFromUrl,
} from '../../core/webintel/psi';
import { COLLECTOR_VERSION } from '../../core/webintel/types';
import type { SqliteDatabase } from '../../db/client';
import { AuditRepository } from '../../db/repo/audit-repo';
import { BusinessRepository } from '../../db/repo/business-repo';
import { EvidenceRepository } from '../../db/repo/evidence-repo';
import { Phase7EvidenceRepository } from '../../db/repo/phase7-evidence-repo';
import { WebsiteRepository } from '../../db/repo/website-repo';
import type { PsiResultDto } from '../../shared/types';
import type { GlobalRateGovernor } from '../../worker/governor';
import type { MainSecretVault } from '../gmail/token-store';

const PSI_REQUEST_TIMEOUT_MS = 25_000;
const DEFAULT_PSI_RETRY_DELAYS_MS = [750, 2000] as const;

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs optional Google PageSpeed Insights (mobile strategy) as purely observational
 * speed evidence. Never modifies website classification, scoring, or qualification.
 */
export class MainPsiService {
  private readonly auditRepo: AuditRepository;
  private readonly businessRepo: BusinessRepository;
  private readonly websiteRepo: WebsiteRepository;
  private readonly evidenceRepo: EvidenceRepository;
  private readonly phase7Repo: Phase7EvidenceRepository;
  private readonly fetchImpl: typeof fetch;
  private readonly governor?: GlobalRateGovernor;
  private readonly retryDelaysMs: readonly number[];

  constructor(
    db: SqliteDatabase,
    private readonly secretVault: MainSecretVault,
    options?: {
      governor?: GlobalRateGovernor;
      fetchImpl?: typeof fetch;
      retryDelaysMs?: readonly number[];
    },
  ) {
    this.auditRepo = new AuditRepository(db);
    this.businessRepo = new BusinessRepository(db);
    this.websiteRepo = new WebsiteRepository(db);
    this.evidenceRepo = new EvidenceRepository(db);
    this.phase7Repo = new Phase7EvidenceRepository(db);
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.governor = options?.governor;
    this.retryDelaysMs = options?.retryDelaysMs ?? DEFAULT_PSI_RETRY_DELAYS_MS;
  }

  async runForBusiness(input: {
    businessId: string;
    force?: boolean;
    nowIso?: string;
  }): Promise<PsiResultDto> {
    const business = this.businessRepo.getById(input.businessId);
    if (!business || business.mergedIntoId) {
      throw new Error(`Business not found: ${input.businessId}`);
    }

    const websites = this.websiteRepo.listByBusiness(business.id);
    const preferred =
      websites.find(
        (w) =>
          w.classification === 'CONFIRMED_OFFICIAL_WEBSITE' ||
          w.classification === 'WEBSITE_POSSIBLY_OUTDATED',
      ) ?? websites[0];

    if (!preferred?.url) {
      throw new Error(
        'Business does not have a confirmed or candidate website URL for PageSpeed Insights.',
      );
    }

    const targetUrl = preferred.url;
    let domain = preferred.domain?.trim().toLowerCase();
    if (!domain) {
      try {
        domain = new URL(targetUrl).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        throw new Error('Website URL is invalid for PageSpeed Insights.');
      }
    }

    const nowIso = input.nowIso ?? nowIsoUtc();
    if (!input.force) {
      const cached = this.phase7Repo.getCachedPsi(domain, nowIso);
      if (cached && cached.status === 'success') {
        return cached;
      }
    }

    const apiKey = this.secretVault.getPsiApiKey();
    const requestUrl = buildPsiRequestUrl(targetUrl, apiKey);
    const cleanRequestedUrl = redactPsiKeyFromUrl(requestUrl);

    let httpStatus: number | null = null;
    let rawBody: unknown = null;
    let errorMessage: string | null = null;

    const executeSingleAttempt = async (): Promise<Response> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PSI_REQUEST_TIMEOUT_MS);
      try {
        return await this.fetchImpl(requestUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    };

    const maxAttempts = 1 + this.retryDelaysMs.length;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      httpStatus = null;
      rawBody = null;
      errorMessage = null;
      let retryAfterHeader: string | null = null;

      try {
        const response = this.governor
          ? await this.governor.runForHost('www.googleapis.com', undefined, executeSingleAttempt)
          : await executeSingleAttempt();
        httpStatus = response.status;
        retryAfterHeader = response.headers?.get?.('retry-after') ?? null;
        try {
          rawBody = (await response.json()) as unknown;
        } catch {
          rawBody = null;
        }
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err);
        errorMessage = redactPsiKeyFromUrl(rawErr);
      }

      const isTransientStatus =
        httpStatus === 429 || (httpStatus !== null && httpStatus >= 500 && httpStatus < 600);
      const shouldRetry =
        attempt < maxAttempts - 1 && (errorMessage !== null || isTransientStatus);

      if (!shouldRetry) {
        break;
      }

      const defaultDelay = this.retryDelaysMs[attempt] ?? 0;
      const parsedRetrySec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const delayMs =
        Number.isFinite(parsedRetrySec) && parsedRetrySec > 0
          ? Math.min(defaultDelay, Math.round(parsedRetrySec * 1000))
          : defaultDelay;
      await sleepMs(delayMs);
    }

    const parsed = parsePsiApiResponse({
      httpStatus,
      rawBody,
      requestedUrl: cleanRequestedUrl,
      errorMessage,
      nowIso,
    });

    let evidenceId: string | null = null;
    if (parsed.status === 'success') {
      const ev = this.evidenceRepo.append({
        businessId: business.id,
        kind: 'psi_mobile',
        url: targetUrl,
        observedAt: parsed.fetchedAt,
        value: {
          strategy: 'mobile',
          performanceScore: parsed.performanceScore,
          metrics: parsed.metrics,
          auditSnapshot: parsed.auditSnapshot,
          requestedUrl: parsed.requestedUrl,
        },
        collectorVersion: COLLECTOR_VERSION,
      });
      evidenceId = ev.id;
    }

    const saved = this.phase7Repo.upsertPsiCache({
      domain,
      requestedUrl: parsed.requestedUrl,
      status: parsed.status,
      performanceScore: parsed.performanceScore,
      metrics: parsed.metrics,
      auditSnapshot: parsed.auditSnapshot,
      evidenceId,
      fetchedAt: parsed.fetchedAt,
      expiresAt: parsed.expiresAt,
    });

    this.auditRepo.record({
      actor: 'human',
      action: 'research.psi_mobile',
      entity: 'business',
      entityId: business.id,
      after: {
        domain,
        status: parsed.status,
        performanceScore: parsed.performanceScore,
        evidenceId,
      },
    });

    return {
      ...saved,
      errorMessage: parsed.errorMessage,
    };
  }
}
