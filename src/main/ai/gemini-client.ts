import {
  AiProviderError,
  buildGeminiRequestBody,
  DEFAULT_GEMINI_MODEL,
  parseGeminiGenerateContentResponse,
  redactAiSecrets,
  type AiBatchRequest,
  type AiProviderAdapter,
  type AiProviderResult,
} from '../../core/ai';
import type { GlobalRateGovernor } from '../../worker/governor';

export interface GeminiClientOptions {
  apiKey: string;
  model?: string;
  governor?: GlobalRateGovernor;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

/**
 * Main-process-only Google Gemini REST client.
 * Keeps API keys exclusively in Main process memory and passes the key via
 * `x-goog-api-key` header (never in URLs, logs, renderer, or worker).
 */
export class GeminiApiClient implements AiProviderAdapter {
  readonly id = 'gemini';
  readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: GeminiClientOptions) {
    this.model = (options.model ?? DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
    this.baseUrl = (options.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  async generateBatchDrafts(request: AiBatchRequest): Promise<AiProviderResult> {
    const { body, model } = buildGeminiRequestBody({
      ...request,
      model: request.model ?? this.model,
    });
    const endpoint = `${this.baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const startedAt = Date.now();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-goog-api-key': this.options.apiKey,
    };

    if (request.signal?.aborted) {
      throw new AiProviderError({
        code: 'cancelled',
        providerId: 'gemini',
        message: 'Gemini request cancelled',
        retryable: false,
      });
    }

    const bodyJson = JSON.stringify(body);
    let rawPayload: unknown;
    if (this.options.governor) {
      if (typeof this.options.governor.canConsumeAiBudget === 'function') {
        const estimatedInputTokens = Math.ceil(bodyJson.length / 4);
        const budget = this.options.governor.canConsumeAiBudget('gemini', estimatedInputTokens, model);
        if (!budget.allowed) {
          throw new AiProviderError({
            code: 'rate_limit',
            providerId: 'gemini',
            status: 429,
            retryAfterMs: budget.retryAfterMs,
            message: `Gemini free-tier budget reached (${budget.reason ?? 'rate_limit'}).`,
            retryable: true,
          });
        }
      }
      try {
        rawPayload = await this.options.governor.requestJson<unknown>({
          service: 'gemini_api',
          url: endpoint,
          method: 'POST',
          headers,
          body: bodyJson,
          signal: request.signal,
          maxRetries: 2,
          requireContactEmail: false,
          failFastOn429: true,
        });
      } catch (err) {
        if (request.signal?.aborted) {
          throw new AiProviderError({
            code: 'cancelled',
            providerId: 'gemini',
            message: 'Gemini request cancelled',
            retryable: false,
          });
        }
        if (err instanceof AiProviderError) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (/\bHTTP\s*(401|403)\b/i.test(msg)) {
          throw new AiProviderError({
            code: 'auth_error',
            providerId: 'gemini',
            status: /\bHTTP\s*403\b/i.test(msg) ? 403 : 401,
            message: msg,
            retryable: false,
          });
        }
        if (/\bHTTP\s*(400|404)\b/i.test(msg)) {
          const status = /\bHTTP\s*404\b/i.test(msg) ? 404 : 400;
          throw new AiProviderError({
            code: 'invalid_model',
            providerId: 'gemini',
            status,
            message: msg,
            retryable: false,
          });
        }
        if (/\bHTTP\s*429\b/i.test(msg)) {
          throw new AiProviderError({
            code: 'rate_limit',
            providerId: 'gemini',
            status: 429,
            message: msg,
            retryable: true,
          });
        }
        if (/\bHTTP\s*4\d\d\b/i.test(msg)) {
          throw new AiProviderError({
            code: 'invalid_response',
            providerId: 'gemini',
            message: msg,
            retryable: false,
          });
        }
        if (/\bHTTP\s*5\d\d\b/i.test(msg)) {
          throw new AiProviderError({
            code: 'server_error',
            providerId: 'gemini',
            message: msg,
            retryable: true,
          });
        }
        throw new AiProviderError({
          code: /timed?\s*out/i.test(msg) ? 'timeout' : 'network_error',
          providerId: 'gemini',
          message: msg,
          retryable: true,
        });
      }
    } else {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error('Gemini request timed out'));
      }, this.timeoutMs);
      const onCallerAbort = () => controller.abort(new Error('Gemini request cancelled'));
      request.signal?.addEventListener('abort', onCallerAbort, { once: true });
      try {
        const response = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            throw new AiProviderError({
              code: 'auth_error',
              providerId: 'gemini',
              status: response.status,
              message: `Gemini API request failed (HTTP ${response.status})`,
              retryable: false,
            });
          }
          if (response.status === 400 || response.status === 404) {
            throw new AiProviderError({
              code: 'invalid_model',
              providerId: 'gemini',
              status: response.status,
              message: `Gemini API request failed (HTTP ${response.status})`,
              retryable: false,
            });
          }
          if (response.status === 429) {
            throw new AiProviderError({
              code: 'rate_limit',
              providerId: 'gemini',
              status: 429,
              message: 'Gemini API request failed (HTTP 429)',
              retryable: true,
            });
          }
          throw new AiProviderError({
            code: response.status >= 500 ? 'server_error' : 'network_error',
            providerId: 'gemini',
            status: response.status,
            message: `Gemini API request failed (HTTP ${response.status})`,
            retryable: response.status >= 500,
          });
        }
        rawPayload = await response.json();
      } catch (err) {
        if (request.signal?.aborted) {
          throw new AiProviderError({
            code: 'cancelled',
            providerId: 'gemini',
            message: 'Gemini request cancelled',
            retryable: false,
          });
        }
        if (err instanceof AiProviderError) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        throw new AiProviderError({
          code: timedOut ? 'timeout' : 'network_error',
          providerId: 'gemini',
          message: msg,
          retryable: true,
        });
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener('abort', onCallerAbort);
      }
    }

    const latencyMs = Math.max(0, Date.now() - startedAt);
    const result = parseGeminiGenerateContentResponse(rawPayload, model, latencyMs);
    if (typeof this.options.governor?.recordAiUsage === 'function') {
      this.options.governor.recordAiUsage('gemini', {
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        model,
      });
    }
    return result;
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const endpoint = `${this.baseUrl}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Gemini connection check timed out')), 12_000);
    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.options.apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: '{"ping":true}' }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 16,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          return { ok: false, message: `Gemini rejected the API key (HTTP ${response.status}).` };
        }
        return { ok: false, message: `Gemini connection check failed (HTTP ${response.status}).` };
      }

      return { ok: true, message: `Connected cleanly to Gemini (${this.model}).` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: redactAiSecrets(msg) };
    } finally {
      clearTimeout(timer);
    }
  }
}
