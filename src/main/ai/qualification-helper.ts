import type { Logger } from 'pino';
import type { z } from 'zod';
import {
  buildSnippetEmailExtractionPrompt,
  buildWebsiteDisambiguationPrompt,
  DEFAULT_GEMINI_MODEL,
  redactAiSecrets,
  SnippetEmailExtractionSchema,
  WebsiteDisambiguationResultSchema,
  type PromptPackage,
  type SnippetEmailExtractionInput,
  type SnippetEmailExtractionResult,
  type WebsiteDisambiguationInput,
  type WebsiteDisambiguationResult,
} from '../../core/ai';
import type { SqliteDatabase } from '../../db/client';
import { SettingRepository } from '../../db/repo/setting-repo';
import type { GlobalRateGovernor } from '../../worker/governor';
import type { MainSecretVault } from '../gmail/token-store';
import { GeminiApiClient } from './gemini-client';
import { GROQ_FAST_MODEL, GroqApiClient } from './groq-client';

export interface QualificationAiHelperOptions {
  db: SqliteDatabase;
  secretVault: MainSecretVault;
  governor?: GlobalRateGovernor;
  fetchImpl?: typeof fetch;
  logger?: Logger;
  groqModel?: string;
  geminiModel?: string;
  timeoutMs?: number;
}

type ProviderKind = 'groq' | 'gemini';

interface ProviderCandidate {
  kind: ProviderKind;
  apiKey: string;
  model: string;
}

interface RawUsage {
  inputTokens: number;
  outputTokens: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';

function stripJsonCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('```')) {
    return trimmed;
  }
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

function extractGroqTextAndUsage(rawPayload: unknown): { text: string; usage: RawUsage } {
  const payload = rawPayload as {
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    error?: { message?: unknown };
  };

  if (payload?.error) {
    const msg = typeof payload.error.message === 'string' ? payload.error.message : 'Groq API error';
    throw new Error(msg);
  }

  const content = payload?.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text) {
    throw new Error('Groq response did not include message content.');
  }

  return {
    text,
    usage: {
      inputTokens: typeof payload?.usage?.prompt_tokens === 'number' ? payload.usage.prompt_tokens : 0,
      outputTokens:
        typeof payload?.usage?.completion_tokens === 'number' ? payload.usage.completion_tokens : 0,
    },
  };
}

function extractGeminiTextAndUsage(rawPayload: unknown): { text: string; usage: RawUsage } {
  const payload = rawPayload as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
    usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown };
    error?: { message?: unknown; code?: unknown };
  };

  if (payload?.error) {
    const msg = typeof payload.error.message === 'string' ? payload.error.message : 'Gemini API error';
    throw new Error(msg);
  }

  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  if (!text) {
    throw new Error('Gemini response did not include text output.');
  }

  return {
    text,
    usage: {
      inputTokens:
        typeof payload?.usageMetadata?.promptTokenCount === 'number'
          ? payload.usageMetadata.promptTokenCount
          : 0,
      outputTokens:
        typeof payload?.usageMetadata?.candidatesTokenCount === 'number'
          ? payload.usageMetadata.candidatesTokenCount
          : 0,
    },
  };
}

async function fetchJsonWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  bodyJson: string,
  timeoutMs: number,
  callerSignal?: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`AI qualification request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onCallerAbort = () => controller.abort(new Error('AI qualification request cancelled'));
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      throw new Error('AI qualification request cancelled');
    }
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: bodyJson,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

export class MainQualificationAiHelper {
  private readonly settingRepo: SettingRepository;
  private readonly fetchImpl: typeof fetch;
  private readonly groqModel: string;
  private readonly geminiModel: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: QualificationAiHelperOptions) {
    this.settingRepo = new SettingRepository(options.db);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.groqModel = options.groqModel?.trim() || GROQ_FAST_MODEL;
    this.geminiModel = options.geminiModel?.trim() || DEFAULT_GEMINI_MODEL;
    this.timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  }

  private resolveCandidates(): ProviderCandidate[] {
    const meta = this.settingRepo.getAiSettingsMeta();
    if (meta.provider === 'template_only') {
      return [];
    }

    let groqKey: string | null = null;
    let geminiKey: string | null = null;
    try {
      groqKey = this.options.secretVault.getGroqApiKey();
    } catch {
      groqKey = null;
    }
    try {
      geminiKey = this.options.secretVault.getGeminiApiKey();
    } catch {
      geminiKey = null;
    }

    const groqCandidate: ProviderCandidate | null = groqKey
      ? {
          kind: 'groq',
          apiKey: groqKey,
          model: new GroqApiClient({
            apiKey: groqKey,
            model: this.groqModel,
            governor: this.options.governor,
            fetchImpl: this.fetchImpl,
          }).model,
        }
      : null;

    const geminiCandidate: ProviderCandidate | null = geminiKey
      ? {
          kind: 'gemini',
          apiKey: geminiKey,
          model: new GeminiApiClient({
            apiKey: geminiKey,
            model: this.geminiModel,
            governor: this.options.governor,
            fetchImpl: this.fetchImpl,
          }).model,
        }
      : null;

    if (meta.provider === 'gemini' && geminiCandidate) {
      return groqCandidate ? [geminiCandidate, groqCandidate] : [geminiCandidate];
    }

    const ordered: ProviderCandidate[] = [];
    if (groqCandidate) {
      ordered.push(groqCandidate);
    }
    if (geminiCandidate) {
      ordered.push(geminiCandidate);
    }
    return ordered;
  }

  private async invokeProvider<T>(
    candidate: ProviderCandidate,
    pkg: PromptPackage,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const governor = this.options.governor;
    if (governor && typeof governor.canConsumeAiBudget === 'function') {
      const budget = governor.canConsumeAiBudget(
        candidate.kind,
        pkg.estimatedTokens,
        candidate.model,
      );
      if (!budget.allowed) {
        throw new Error(
          `${candidate.kind} free-tier budget reached (${budget.reason ?? 'rate_limit'})`,
        );
      }
    }

    const isGroq = candidate.kind === 'groq';
    const url = isGroq
      ? GROQ_CHAT_COMPLETIONS_URL
      : `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(candidate.model)}:generateContent`;

    const headers: Record<string, string> = isGroq
      ? {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${candidate.apiKey}`,
        }
      : {
          'Content-Type': 'application/json',
          'x-goog-api-key': candidate.apiKey,
        };

    const bodyObj = isGroq
      ? {
          model: candidate.model,
          temperature: 0.1,
          max_tokens: 600,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: pkg.systemPrompt },
            { role: 'user', content: pkg.userPrompt },
          ],
        }
      : {
          systemInstruction: {
            parts: [{ text: pkg.systemPrompt }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: pkg.userPrompt }],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 600,
            responseMimeType: 'application/json',
            thinkingConfig: {
              thinkingBudget: 0,
            },
          },
        };

    const bodyJson = JSON.stringify(bodyObj);
    const rawPayload = governor
      ? await governor.requestJson<unknown>({
          service: isGroq ? 'groq_api' : 'gemini_api',
          url,
          method: 'POST',
          headers,
          body: bodyJson,
          signal,
          maxRetries: 1,
          requireContactEmail: false,
          failFastOn429: true,
        })
      : await fetchJsonWithTimeout(
          this.fetchImpl,
          url,
          headers,
          bodyJson,
          this.timeoutMs,
          signal,
        );

    const { text, usage } = isGroq
      ? extractGroqTextAndUsage(rawPayload)
      : extractGeminiTextAndUsage(rawPayload);

    if (governor && typeof governor.recordAiUsage === 'function') {
      governor.recordAiUsage(candidate.kind, {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        model: candidate.model,
      });
    }

    const parsedJson: unknown = JSON.parse(stripJsonCodeFences(text));
    const validated = schema.safeParse(parsedJson);
    if (!validated.success) {
      throw new Error(
        `${candidate.kind} JSON failed schema validation: ${validated.error.message}`,
      );
    }

    return validated.data;
  }

  private async runWithFailover<T>(
    operationName: string,
    pkg: PromptPackage,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
  ): Promise<T | null> {
    const candidates = this.resolveCandidates();
    if (candidates.length === 0) {
      return null;
    }

    for (const candidate of candidates) {
      if (signal?.aborted) {
        return null;
      }
      try {
        return await this.invokeProvider(candidate, pkg, schema, signal);
      } catch (err) {
        const safeMsg = redactAiSecrets(err instanceof Error ? err.message : String(err));
        this.options.logger?.warn(
          { provider: candidate.kind, model: candidate.model, operationName, error: safeMsg },
          'AI qualification provider failed; trying failover if available',
        );
      }
    }

    return null;
  }

  async disambiguateWebsiteWithAi(
    input: WebsiteDisambiguationInput,
    signal?: AbortSignal,
  ): Promise<WebsiteDisambiguationResult | null> {
    if (input.results.length === 0) {
      return null;
    }
    const pkg = buildWebsiteDisambiguationPrompt(input);
    return this.runWithFailover(
      'website_disambiguation',
      pkg,
      WebsiteDisambiguationResultSchema,
      signal,
    );
  }

  async extractSnippetEmailsWithAi(
    input: SnippetEmailExtractionInput,
    signal?: AbortSignal,
  ): Promise<SnippetEmailExtractionResult | null> {
    if (input.snippets.length === 0) {
      return null;
    }
    const pkg = buildSnippetEmailExtractionPrompt(input);
    return this.runWithFailover(
      'snippet_email_extraction',
      pkg,
      SnippetEmailExtractionSchema,
      signal,
    );
  }
}

export async function disambiguateWebsiteWithAi(
  options: QualificationAiHelperOptions,
  input: WebsiteDisambiguationInput,
  signal?: AbortSignal,
): Promise<WebsiteDisambiguationResult | null> {
  return new MainQualificationAiHelper(options).disambiguateWebsiteWithAi(input, signal);
}

export async function extractSnippetEmailsWithAi(
  options: QualificationAiHelperOptions,
  input: SnippetEmailExtractionInput,
  signal?: AbortSignal,
): Promise<SnippetEmailExtractionResult | null> {
  return new MainQualificationAiHelper(options).extractSnippetEmailsWithAi(input, signal);
}
