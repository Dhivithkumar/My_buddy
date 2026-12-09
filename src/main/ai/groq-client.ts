import {
  AiProviderError,
  buildGroqChatCompletionBody,
  DEFAULT_GROQ_MODEL,
  parseGroqChatCompletionResponse,
  redactAiSecrets,
  SUPPORTED_GROQ_MODELS,
  type AiBatchRequest,
  type AiProviderAdapter,
  type AiProviderResult,
} from '../../core/ai';
import type { GlobalRateGovernor } from '../../worker/governor';

export const GROQ_FAST_MODEL = 'llama-3.1-8b-instant' as const;

export function isSupportedGroqModel(model: string): boolean {
  return (SUPPORTED_GROQ_MODELS as readonly string[]).includes(model.trim());
}

export interface GroqClientOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  governor?: GlobalRateGovernor;
  fetchImpl?: typeof fetch;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  maxRetryAfterWaitMs?: number;
  backoffBaseMs?: number;
  sleepMs?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function parseRetryAfterHeaderMs(headerVal: string | null): number | null {
  if (!headerVal) {
    return null;
  }
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const targetMs = Date.parse(headerVal);
  if (Number.isFinite(targetMs)) {
    return Math.max(0, targetMs - Date.now());
  }
  return null;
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

async function extractGroqHttpErrorDetail(response: Response): Promise<{
  rawMsg: string;
  codeText: string;
}> {
  try {
    const raw = (await response.json()) as {
      error?: { message?: unknown; code?: unknown; type?: unknown };
    };
    const rawMsg = typeof raw?.error?.message === 'string' ? raw.error.message : '';
    const codeText = String(raw?.error?.code ?? raw?.error?.type ?? '').toLowerCase();
    return { rawMsg, codeText };
  } catch {
    return { rawMsg: '', codeText: '' };
  }
}

/**
 * Main-process-only Groq OpenAI-compatible REST client.
 * Keeps API keys strictly in Main process memory and attaches Authorization Bearer headers
 * with connection/request timeouts, Retry-After handling, bounded retries, and cancellation.
 */
export class GroqApiClient implements AiProviderAdapter {
  readonly id = 'groq';
  readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly connectTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxRetryAfterWaitMs: number;
  private readonly backoffBaseMs: number;
  private readonly sleepMs: (ms: number, signal?: AbortSignal) => Promise<void>;
  private cooldownUntilMs = 0;

  constructor(private readonly options: GroqClientOptions) {
    this.model = (options.model ?? DEFAULT_GROQ_MODEL).trim() || DEFAULT_GROQ_MODEL;
    this.baseUrl = (options.baseUrl ?? 'https://api.groq.com').replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.connectTimeoutMs = Math.max(100, options.connectTimeoutMs ?? 10_000);
    this.requestTimeoutMs = Math.max(200, options.requestTimeoutMs ?? 20_000);
    this.maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 2));
    this.maxRetryAfterWaitMs = Math.max(0, options.maxRetryAfterWaitMs ?? 3_000);
    this.backoffBaseMs = Math.max(0, options.backoffBaseMs ?? 300);
    this.sleepMs = options.sleepMs ?? defaultSleep;
  }

  private async executeJsonRequest(
    url: string,
    payload: unknown,
    callerSignal?: AbortSignal,
  ): Promise<unknown> {
    if (!this.options.apiKey || !this.options.apiKey.trim()) {
      throw new AiProviderError({
        code: 'auth_error',
        providerId: 'groq',
        message: 'Groq API key is missing.',
        retryable: false,
      });
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.options.apiKey}`,
    };

    const bodyJson = JSON.stringify(payload);
    let lastError: AiProviderError | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (callerSignal?.aborted) {
        throw new AiProviderError({
          code: 'cancelled',
          providerId: 'groq',
          message: 'Groq request cancelled',
          retryable: false,
        });
      }

      const now = Date.now();
      if (this.cooldownUntilMs > now) {
        const remaining = this.cooldownUntilMs - now;
        if (remaining > this.maxRetryAfterWaitMs) {
          throw new AiProviderError({
            code: 'rate_limit',
            providerId: 'groq',
            status: 429,
            retryAfterMs: remaining,
            message: `Groq rate limit active; retry after ${Math.ceil(remaining / 1000)}s.`,
            retryable: true,
          });
        }
        await this.sleepMs(remaining, callerSignal);
      }

      if (this.options.governor) {
        if (typeof this.options.governor.canConsumeAiBudget === 'function') {
          const estimatedInputTokens = Math.ceil(bodyJson.length / 4);
          const budget = this.options.governor.canConsumeAiBudget(
            'groq',
            estimatedInputTokens,
            this.model,
          );
          if (!budget.allowed) {
            throw new AiProviderError({
              code: 'rate_limit',
              providerId: 'groq',
              status: 429,
              retryAfterMs: budget.retryAfterMs,
              message: `Groq free-tier budget reached (${budget.reason ?? 'rate_limit'}).`,
              retryable: true,
            });
          }
        }
        await this.options.governor.prepareServiceCall('groq_api', callerSignal);
      }

      const attemptController = new AbortController();
      let timeoutReason: 'connect' | 'request' | null = null;
      let headersReceived = false;

      const connectTimer = setTimeout(() => {
        if (!headersReceived) {
          timeoutReason = 'connect';
          attemptController.abort(new Error('Groq connection timed out'));
        }
      }, this.connectTimeoutMs);

      const requestTimer = setTimeout(() => {
        timeoutReason = 'request';
        attemptController.abort(new Error('Groq request timed out'));
      }, this.requestTimeoutMs);

      const onCallerAbort = () => {
        attemptController.abort(new Error('Groq request cancelled'));
      };
      callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

      try {
        const response = await this.fetchImpl(url, {
          method: 'POST',
          headers,
          body: bodyJson,
          signal: attemptController.signal,
        });
        headersReceived = true;
        clearTimeout(connectTimer);

        if (response.status === 401 || response.status === 403) {
          const detail = await extractGroqHttpErrorDetail(response);
          throw new AiProviderError({
            code: 'auth_error',
            providerId: 'groq',
            status: response.status,
            message: detail.rawMsg
              ? `Groq rejected API credentials (HTTP ${response.status}): ${detail.rawMsg}`
              : `Groq rejected API credentials (HTTP ${response.status}).`,
            retryable: false,
          });
        }

        if (response.status === 400 || response.status === 404) {
          const detail = await extractGroqHttpErrorDetail(response);
          const isModelError =
            response.status === 404 ||
            detail.codeText.includes('model_not_found') ||
            detail.codeText.includes('model_decommissioned') ||
            /\bmodel\b/i.test(detail.rawMsg);
          throw new AiProviderError({
            code: isModelError ? 'invalid_model' : 'invalid_response',
            providerId: 'groq',
            status: response.status,
            message: isModelError
              ? `Groq model "${this.model}" is invalid or unavailable (${detail.rawMsg || `HTTP ${response.status}`}).`
              : `Groq rejected request (HTTP ${response.status}): ${detail.rawMsg || 'bad request'}`,
            retryable: false,
          });
        }

        if (response.status === 429) {
          const retryAfterMs = parseRetryAfterHeaderMs(response.headers.get('Retry-After'));
          const detail = await extractGroqHttpErrorDetail(response);
          const effectiveWaitMs =
            retryAfterMs ?? Math.min(this.maxRetryAfterWaitMs, this.backoffBaseMs * Math.pow(2, attempt));
          this.cooldownUntilMs = Date.now() + effectiveWaitMs;
          lastError = new AiProviderError({
            code: 'rate_limit',
            providerId: 'groq',
            status: 429,
            retryAfterMs,
            message: detail.rawMsg
              ? `Groq rate limit / quota exceeded (HTTP 429): ${detail.rawMsg}`
              : 'Groq rate limit / quota exceeded (HTTP 429).',
            retryable: true,
          });

          if (attempt < this.maxRetries && effectiveWaitMs <= this.maxRetryAfterWaitMs) {
            await this.sleepMs(effectiveWaitMs, callerSignal);
            this.cooldownUntilMs = 0;
            continue;
          }
          throw lastError;
        }

        if (response.status >= 500) {
          lastError = new AiProviderError({
            code: 'server_error',
            providerId: 'groq',
            status: response.status,
            message: `Groq server error (HTTP ${response.status}).`,
            retryable: true,
          });
          if (attempt < this.maxRetries) {
            await this.sleepMs(this.backoffBaseMs * Math.pow(2, attempt), callerSignal);
            continue;
          }
          throw lastError;
        }

        if (!response.ok) {
          throw new AiProviderError({
            code: 'network_error',
            providerId: 'groq',
            status: response.status,
            message: `Groq API request failed (HTTP ${response.status}).`,
            retryable: false,
          });
        }

        return (await response.json()) as unknown;
      } catch (err) {
        if (callerSignal?.aborted) {
          throw new AiProviderError({
            code: 'cancelled',
            providerId: 'groq',
            message: 'Groq request cancelled',
            retryable: false,
          });
        }
        if (err instanceof AiProviderError) {
          if (!err.retryable || err.code === 'rate_limit') {
            throw err;
          }
          lastError = err;
        } else if (timeoutReason || (err instanceof Error && err.name === 'AbortError')) {
          lastError = new AiProviderError({
            code: 'timeout',
            providerId: 'groq',
            message:
              timeoutReason === 'connect'
                ? `Groq connection timed out after ${this.connectTimeoutMs}ms.`
                : `Groq request timed out after ${this.requestTimeoutMs}ms.`,
            retryable: true,
          });
        } else {
          const rawMsg = err instanceof Error ? err.message : String(err);
          const isJsonParseErr = err instanceof SyntaxError || /json/i.test(rawMsg);
          lastError = new AiProviderError({
            code: isJsonParseErr ? 'invalid_response' : 'network_error',
            providerId: 'groq',
            message: isJsonParseErr
              ? `Groq returned malformed JSON response: ${rawMsg}`
              : `Groq network/connection error: ${rawMsg}`,
            retryable: !isJsonParseErr,
          });
          if (!lastError.retryable) {
            throw lastError;
          }
        }

        if (attempt < this.maxRetries && lastError.retryable) {
          await this.sleepMs(this.backoffBaseMs * Math.pow(2, attempt), callerSignal);
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(connectTimer);
        clearTimeout(requestTimer);
        callerSignal?.removeEventListener('abort', onCallerAbort);
      }
    }

    throw (
      lastError ??
      new AiProviderError({
        code: 'network_error',
        providerId: 'groq',
        message: 'Groq request failed.',
        retryable: true,
      })
    );
  }

  async generateBatchDrafts(request: AiBatchRequest): Promise<AiProviderResult> {
    const { body, model } = buildGroqChatCompletionBody(request, request.model ?? this.model);
    const endpoint = `${this.baseUrl}/openai/v1/chat/completions`;
    const startedAt = Date.now();
    const rawPayload = await this.executeJsonRequest(endpoint, body, request.signal);
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const result = parseGroqChatCompletionResponse(rawPayload, model, latencyMs);
    if (typeof this.options.governor?.recordAiUsage === 'function') {
      this.options.governor.recordAiUsage('groq', {
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        model,
      });
    }
    return result;
  }

  async testConnection(): Promise<{ ok: boolean; code?: string; message: string }> {
    const endpoint = `${this.baseUrl}/openai/v1/chat/completions`;
    try {
      await this.executeJsonRequest(endpoint, {
        model: this.model,
        temperature: 0,
        max_tokens: 16,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: '{"ping":true}' }],
      });
      return {
        ok: true,
        message: `Connected cleanly to Groq (${this.model}).`,
      };
    } catch (err) {
      if (err instanceof AiProviderError) {
        return {
          ok: false,
          code: err.code,
          message: redactAiSecrets(err.message),
        };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        code: 'network_error',
        message: redactAiSecrets(msg),
      };
    }
  }
}
