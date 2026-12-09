import type { Logger } from 'pino';
import { nowIsoUtc } from '../core/ids';
import type { GovernorSettings, QuotaRepository } from '../db/repo/quota-repo';

export type GovernedService =
  | 'nominatim'
  | 'overpass'
  | 'wikidata'
  | 'extract_download'
  | 'website_fetch'
  | 'crt_sh'
  | 'gemini_api'
  | 'groq_api'
  | 'gmail_send';

export type AiBudgetProvider = 'gemini' | 'groq';

export interface AiProviderBudgetLimits {
  rpm: number;
  tpm: number;
  rpd: number;
}

export interface AiBudgetCheckResult {
  allowed: boolean;
  reason?: 'rpm_exceeded' | 'tpm_exceeded' | 'rpd_exceeded' | 'cooldown_active';
  retryAfterMs: number;
  remainingRpm: number;
  remainingTpm: number;
  remainingRpd: number;
}

export interface AiUsageRecordInput {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  requests?: number;
  model?: string;
}

export const DEFAULT_AI_PROVIDER_LIMITS: Record<AiBudgetProvider, AiProviderBudgetLimits> = {
  gemini: { rpm: 15, tpm: 250_000, rpd: 1_000 },
  groq: { rpm: 30, tpm: 12_000, rpd: 1_000 },
};

const GROQ_MODEL_LIMIT_OVERRIDES: Record<string, AiProviderBudgetLimits> = {
  'llama-3.1-8b-instant': { rpm: 30, tpm: 20_000, rpd: 14_400 },
};

export interface GovernorRequestOptions {
  service: GovernedService;
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  maxRetries?: number;
  requireContactEmail?: boolean;
  failFastOn429?: boolean;
  max429WaitMs?: number;
}

export interface GovernorDependencies {
  quotaRepo: QuotaRepository;
  logger?: Logger;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  sleepMs?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Request cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Request cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) {
    return null;
  }
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

export class GlobalRateGovernor {
  private readonly lastCallAtMs = new Map<GovernedService, number>();
  private readonly cooldownUntilMs = new Map<GovernedService, number>();
  private readonly serviceQueues = new Map<GovernedService, Promise<unknown>>();
  private readonly hostLastCallAtMs = new Map<string, number>();
  private readonly hostQueues = new Map<string, Promise<unknown>>();
  private readonly aiMinuteUsage = new Map<AiBudgetProvider, Array<{ timestampMs: number; tokens: number }>>();
  private readonly aiDailyUsage = new Map<string, number>();
  private activeWebsiteFetches = 0;
  private readonly maxWebsiteConcurrency = 4;

  private readonly fetchImpl: typeof fetch;
  private readonly nowMs: () => number;
  private readonly sleepMs: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(private readonly deps: GovernorDependencies) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.nowMs = deps.nowMs ?? (() => Date.now());
    this.sleepMs = deps.sleepMs ?? defaultSleep;
  }

  getSettings(): GovernorSettings {
    return this.deps.quotaRepo.getGovernorSettings();
  }

  buildUserAgent(settings: GovernorSettings, requireEmail: boolean): string {
    const email = settings.nominatimContactEmail.trim();
    if (requireEmail && !email) {
      throw new Error(
        'Contact email is required for Nominatim/Overpass User-Agent. Configure a real contact email in Settings before running live map lookups.',
      );
    }
    return email
      ? `MyBuddyAI/0.2.0 (contact: ${email})`
      : 'MyBuddyAI/0.2.0 (local-desktop)';
  }

  private getMinSpacingMs(service: GovernedService, settings: GovernorSettings): number {
    switch (service) {
      case 'nominatim':
        return Math.max(1000, settings.nominatimMinIntervalMs);
      case 'overpass':
        return Math.max(5000, settings.overpassMinIntervalMs);
      case 'wikidata':
        return 2000;
      case 'extract_download':
        return 1000;
      case 'website_fetch':
        return 1000;
      case 'crt_sh':
        return 5000;
      case 'gemini_api':
      case 'groq_api':
        return 250;
      case 'gmail_send':
        return 1000;
    }
  }

  /**
   * Executes a website-fetch task respecting global concurrency <= 4,
   * per-host serialization, >= 1s spacing per host, and quota tracking.
   */
  async runForHost<T>(
    hostname: string,
    signal: AbortSignal | undefined,
    task: (userAgent: string) => Promise<T>,
  ): Promise<T> {
    const hostKey = hostname.trim().toLowerCase();
    const prev = this.hostQueues.get(hostKey) ?? Promise.resolve();

    const nextTask = prev.catch(() => undefined).then(async () => {
      while (this.activeWebsiteFetches >= this.maxWebsiteConcurrency) {
        await this.sleepMs(50, signal);
      }

      const lastAt = this.hostLastCallAtMs.get(hostKey) ?? 0;
      const now = this.nowMs();
      const waitMs = lastAt > 0 ? Math.max(0, lastAt + 1000 - now) : 0;
      if (waitMs > 0) {
        await this.sleepMs(waitMs, signal);
      }

      this.activeWebsiteFetches += 1;
      this.hostLastCallAtMs.set(hostKey, this.nowMs());
      const dayKey = nowIsoUtc().slice(0, 10);
      this.deps.quotaRepo.incrementQuota('website_fetch', dayKey, 1);

      const settings = this.getSettings();
      const userAgent = this.buildUserAgent(settings, false);

      try {
        return await task(userAgent);
      } finally {
        this.activeWebsiteFetches = Math.max(0, this.activeWebsiteFetches - 1);
      }
    });

    this.hostQueues.set(hostKey, nextTask);
    return nextTask;
  }

  /**
   * Serializes requests per service, enforces spacing + 429 cooldowns + bounded
   * 5xx/timeout retries, and logs usage via Pino without exposing secrets.
   */
  requestJson<T = unknown>(options: GovernorRequestOptions): Promise<T> {
    const prev = this.serviceQueues.get(options.service) ?? Promise.resolve();
    const nextTask = prev.catch(() => undefined).then(() => this.executeWithRetries<T>(options));
    this.serviceQueues.set(options.service, nextTask);
    return nextTask;
  }

  /**
   * Reserves the next rate-governed slot for a managed provider request
   * and increments daily quota telemetry without owning retry/fallback semantics.
   */
  async prepareServiceCall(service: GovernedService, signal?: AbortSignal): Promise<void> {
    const settings = this.getSettings();
    await this.waitForSlot(service, settings, signal);
    this.lastCallAtMs.set(service, this.nowMs());
    const dayKey = nowIsoUtc().slice(0, 10);
    this.deps.quotaRepo.incrementQuota(service, dayKey, 1);
  }

  private getAiServiceName(provider: AiBudgetProvider): GovernedService {
    return provider === 'gemini' ? 'gemini_api' : 'groq_api';
  }

  private getAiLimits(provider: AiBudgetProvider, model?: string): AiProviderBudgetLimits {
    if (provider === 'groq' && model && GROQ_MODEL_LIMIT_OVERRIDES[model]) {
      return GROQ_MODEL_LIMIT_OVERRIDES[model]!;
    }
    return DEFAULT_AI_PROVIDER_LIMITS[provider];
  }

  private pruneAiMinuteWindow(provider: AiBudgetProvider, now: number): Array<{ timestampMs: number; tokens: number }> {
    const cutoff = now - 60_000;
    const existing = this.aiMinuteUsage.get(provider) ?? [];
    const active = existing.filter((entry) => entry.timestampMs > cutoff);
    this.aiMinuteUsage.set(provider, active);
    return active;
  }

  private getDayKey(now: number): string {
    return new Date(now).toISOString().slice(0, 10);
  }

  /**
   * Checks whether an AI provider request fits within free-tier RPM, TPM, and RPD budgets
   * and is not currently in a 429 cooldown window.
   */
  canConsumeAiBudget(
    provider: AiBudgetProvider,
    estimatedTokens = 0,
    model?: string,
  ): AiBudgetCheckResult {
    const now = this.nowMs();
    const limits = this.getAiLimits(provider, model);
    const service = this.getAiServiceName(provider);
    const activeWindow = this.pruneAiMinuteWindow(provider, now);

    const usedRpm = activeWindow.length;
    const usedTpm = activeWindow.reduce((sum, entry) => sum + entry.tokens, 0);
    const dayKey = this.getDayKey(now);
    const memoryDayCount = this.aiDailyUsage.get(`${provider}:${dayKey}`) ?? 0;
    const persistedDayCount = this.deps.quotaRepo.getQuotaCount(service, dayKey);
    const usedRpd = Math.max(memoryDayCount, persistedDayCount);

    const remainingRpm = Math.max(0, limits.rpm - usedRpm);
    const remainingTpm = Math.max(0, limits.tpm - usedTpm);
    const remainingRpd = Math.max(0, limits.rpd - usedRpd);

    const cooldownUntil = this.cooldownUntilMs.get(service) ?? 0;
    if (cooldownUntil > now) {
      return {
        allowed: false,
        reason: 'cooldown_active',
        retryAfterMs: cooldownUntil - now,
        remainingRpm,
        remainingTpm,
        remainingRpd,
      };
    }

    if (usedRpd >= limits.rpd) {
      const msIntoDay = now % 86_400_000;
      return {
        allowed: false,
        reason: 'rpd_exceeded',
        retryAfterMs: Math.max(1_000, 86_400_000 - msIntoDay),
        remainingRpm,
        remainingTpm,
        remainingRpd: 0,
      };
    }

    const oldestTs = activeWindow[0]?.timestampMs ?? now;
    const windowResetMs = Math.max(1_000, oldestTs + 60_000 - now);

    if (usedRpm >= limits.rpm) {
      return {
        allowed: false,
        reason: 'rpm_exceeded',
        retryAfterMs: windowResetMs,
        remainingRpm: 0,
        remainingTpm,
        remainingRpd,
      };
    }

    const tokensNeeded = Math.max(0, Math.ceil(estimatedTokens));
    if (tokensNeeded > 0 && usedTpm + tokensNeeded > limits.tpm) {
      return {
        allowed: false,
        reason: 'tpm_exceeded',
        retryAfterMs: windowResetMs,
        remainingRpm,
        remainingTpm,
        remainingRpd,
      };
    }

    return {
      allowed: true,
      retryAfterMs: 0,
      remainingRpm,
      remainingTpm,
      remainingRpd,
    };
  }

  /**
   * Records completed AI request and token usage into the provider's rolling 1-minute
   * and daily budget windows.
   */
  recordAiUsage(provider: AiBudgetProvider, usage: AiUsageRecordInput): void {
    const now = this.nowMs();
    const activeWindow = this.pruneAiMinuteWindow(provider, now);
    const totalTokens =
      usage.totalTokens ?? Math.max(0, (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0));
    const requests = Math.max(1, usage.requests ?? 1);

    for (let i = 0; i < requests; i++) {
      activeWindow.push({
        timestampMs: now,
        tokens: i === 0 ? totalTokens : 0,
      });
    }
    this.aiMinuteUsage.set(provider, activeWindow);

    const dayKey = this.getDayKey(now);
    const dailyKey = `${provider}:${dayKey}`;
    this.aiDailyUsage.set(dailyKey, (this.aiDailyUsage.get(dailyKey) ?? 0) + requests);
  }

  private async waitForSlot(
    service: GovernedService,
    settings: GovernorSettings,
    signal?: AbortSignal,
    options?: { failFastOn429?: boolean; max429WaitMs?: number },
  ): Promise<void> {
    const now = this.nowMs();
    const cooldown = this.cooldownUntilMs.get(service) ?? 0;
    if (options?.failFastOn429 && cooldown > now) {
      const remainingCooldown = cooldown - now;
      if (remainingCooldown > (options.max429WaitMs ?? 0)) {
        throw new Error(`${service} rate-limited (HTTP 429)`);
      }
    }
    const lastAt = this.lastCallAtMs.get(service) ?? 0;
    const minSpacing = this.getMinSpacingMs(service, settings);

    const earliestAllowed = Math.max(cooldown, lastAt > 0 ? lastAt + minSpacing : now);
    const waitNeeded = earliestAllowed - now;
    if (waitNeeded > 0) {
      await this.sleepMs(waitNeeded, signal);
    }
  }

  private async executeWithRetries<T>(options: GovernorRequestOptions): Promise<T> {
    const settings = this.getSettings();
    const requireEmail =
      options.requireContactEmail ??
      (options.service === 'nominatim' || options.service === 'overpass');
    const userAgent = this.buildUserAgent(settings, requireEmail);
    const maxRetries = options.maxRetries ?? 2;
    const isAiService = options.service === 'gemini_api' || options.service === 'groq_api';
    const failFastOn429 = options.failFastOn429 ?? isAiService;
    const max429WaitMs = options.max429WaitMs ?? 0;

    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (options.signal?.aborted) {
        throw new Error('Request cancelled');
      }

      await this.waitForSlot(options.service, settings, options.signal, {
        failFastOn429,
        max429WaitMs,
      });

      const timeoutController = new AbortController();
      const timeoutHandle = setTimeout(() => {
        timeoutController.abort(new Error(`Request timed out after ${settings.requestTimeoutMs} ms`));
      }, settings.requestTimeoutMs);

      const onCallerAbort = () => {
        timeoutController.abort(new Error('Request cancelled'));
      };
      options.signal?.addEventListener('abort', onCallerAbort, { once: true });

      this.lastCallAtMs.set(options.service, this.nowMs());
      const dayKey = nowIsoUtc().slice(0, 10);
      this.deps.quotaRepo.incrementQuota(options.service, dayKey, 1);

      try {
        const response = await this.fetchImpl(options.url, {
          method: options.method ?? 'GET',
          headers: {
            'User-Agent': userAgent,
            Accept: 'application/json',
            ...(options.headers ?? {}),
          },
          body: options.body,
          signal: timeoutController.signal,
        });

        if (response.status === 429) {
          const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
          const cooldownMs = failFastOn429
            ? Math.max(1_000, retryAfterMs ?? 60_000)
            : Math.max(60_000, retryAfterMs ?? 60_000);
          this.cooldownUntilMs.set(options.service, this.nowMs() + cooldownMs);
          this.deps.logger?.warn(
            { service: options.service, status: 429, cooldownMs, attempt, failFastOn429 },
            'External service returned HTTP 429; applying cooldown',
          );
          lastError = new Error(`${options.service} rate-limited (HTTP 429)`);
          if (failFastOn429) {
            if (max429WaitMs > 0 && retryAfterMs !== null && retryAfterMs <= max429WaitMs && attempt < maxRetries) {
              await this.sleepMs(retryAfterMs, options.signal);
              this.cooldownUntilMs.delete(options.service);
              continue;
            }
            throw lastError;
          }
          if (attempt < maxRetries) {
            continue;
          }
          throw lastError;
        }

        if (response.status >= 500) {
          lastError = new Error(`${options.service} server error (HTTP ${response.status})`);
          this.deps.logger?.warn(
            { service: options.service, status: response.status, attempt },
            'External service returned HTTP 5xx',
          );
          if (attempt < maxRetries) {
            const backoffMs = 1000 * Math.pow(2, attempt);
            await this.sleepMs(backoffMs, options.signal);
            continue;
          }
          throw lastError;
        }

        if (!response.ok) {
          throw new Error(`${options.service} request failed (HTTP ${response.status})`);
        }

        return (await response.json()) as T;
      } catch (err) {
        if (options.signal?.aborted) {
          throw new Error('Request cancelled');
        }
        const errObj = err instanceof Error ? err : new Error(String(err));
        lastError = errObj;
        this.deps.logger?.warn(
          { service: options.service, attempt, error: errObj.message },
          'External request attempt failed',
        );
        if (attempt < maxRetries && !errObj.message.includes('HTTP 4')) {
          const backoffMs = 1000 * Math.pow(2, attempt);
          await this.sleepMs(backoffMs, options.signal);
          continue;
        }
        throw errObj;
      } finally {
        clearTimeout(timeoutHandle);
        options.signal?.removeEventListener('abort', onCallerAbort);
      }
    }

    throw lastError ?? new Error(`${options.service} request failed`);
  }
}
