import {
  BatchDraftGenerationResponseSchema,
  DEFAULT_GEMINI_MODEL,
  type AiProviderResult,
  type AiUsage,
  type FactCard,
} from './schemas';
import { buildSlotDraftPrompt } from './prompts';

export interface AiBatchRequest {
  cards: readonly FactCard[];
  styleSamples: readonly string[];
  model?: string;
  signal?: AbortSignal;
}

export type AiProviderErrorCode =
  | 'auth_error'
  | 'invalid_model'
  | 'rate_limit'
  | 'server_error'
  | 'timeout'
  | 'network_error'
  | 'invalid_response'
  | 'resource_guard'
  | 'cancelled';

/**
 * Redacts API keys and bearer tokens before surfacing errors to logs, DB, or IPC.
 */
export function redactAiSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]')
    .replace(/gsk_[0-9A-Za-z_-]{10,}/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer [REDACTED]');
}

/**
 * Structured error thrown by AI providers so the router can distinguish
 * retryable/quota fallback failures from permanent credential/model errors.
 */
export class AiProviderError extends Error {
  readonly code: AiProviderErrorCode;
  readonly providerId: string;
  readonly status: number | null;
  readonly retryAfterMs: number | null;
  readonly retryable: boolean;

  constructor(params: {
    code: AiProviderErrorCode;
    providerId: string;
    message: string;
    status?: number | null;
    retryAfterMs?: number | null;
    retryable?: boolean;
  }) {
    super(redactAiSecrets(params.message));
    this.name = 'AiProviderError';
    this.code = params.code;
    this.providerId = params.providerId;
    this.status = params.status ?? null;
    this.retryAfterMs = params.retryAfterMs ?? null;
    this.retryable =
      params.retryable ??
      (params.code === 'rate_limit' ||
        params.code === 'server_error' ||
        params.code === 'timeout' ||
        params.code === 'network_error' ||
        params.code === 'invalid_response' ||
        params.code === 'resource_guard');
  }
}

export interface AiProviderAdapter {
  readonly id: string;
  readonly model: string;
  generateBatchDrafts(request: AiBatchRequest): Promise<AiProviderResult>;
}

export interface GeminiRequestBody {
  systemInstruction: {
    parts: Array<{ text: string }>;
  };
  contents: Array<{
    role: 'user';
    parts: Array<{ text: string }>;
  }>;
  generationConfig: {
    temperature: number;
    maxOutputTokens: number;
    responseMimeType: 'application/json';
    thinkingConfig: {
      thinkingBudget: number;
    };
  };
}

export function buildGeminiRequestBody(
  request: AiBatchRequest,
  maxOutputTokens = 1800,
): { body: GeminiRequestBody; model: string; promptVersion: string } {
  const pkg = buildSlotDraftPrompt(request.cards, request.styleSamples);
  const model = (request.model ?? DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;

  return {
    model,
    promptVersion: pkg.promptVersion,
    body: {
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
        temperature: 0.4,
        maxOutputTokens,
        responseMimeType: 'application/json',
        thinkingConfig: {
          thinkingBudget: 0,
        },
      },
    },
  };
}

interface RawGeminiCandidatePart {
  text?: unknown;
}

interface RawGeminiPayload {
  candidates?: Array<{
    content?: {
      parts?: RawGeminiCandidatePart[];
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: unknown;
    candidatesTokenCount?: unknown;
    cachedContentTokenCount?: unknown;
  };
  error?: {
    message?: unknown;
    code?: unknown;
  };
}

export function parseGeminiGenerateContentResponse(
  rawPayload: unknown,
  model: string,
  latencyMs: number,
): AiProviderResult {
  if (!rawPayload || typeof rawPayload !== 'object') {
    throw new Error('Gemini returned an empty or non-object response.');
  }
  const payload = rawPayload as RawGeminiPayload;
  if (payload.error) {
    const code = typeof payload.error.code === 'number' ? ` (${payload.error.code})` : '';
    const msg =
      typeof payload.error.message === 'string' ? payload.error.message : 'Unknown Gemini API error';
    throw new Error(`Gemini API error${code}: ${msg}`);
  }

  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const joinedText = parts
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();

  if (!joinedText) {
    throw new Error('Gemini response did not include text output.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(joinedText);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Gemini response was not valid JSON: ${message}`);
  }

  const validated = BatchDraftGenerationResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new Error(`Gemini JSON did not match DraftGenerationResult schema: ${validated.error.message}`);
  }

  const usageMeta = payload.usageMetadata ?? {};
  const usage: AiUsage = {
    inputTokens:
      typeof usageMeta.promptTokenCount === 'number' ? usageMeta.promptTokenCount : 0,
    outputTokens:
      typeof usageMeta.candidatesTokenCount === 'number' ? usageMeta.candidatesTokenCount : 0,
    cachedTokens:
      typeof usageMeta.cachedContentTokenCount === 'number' ? usageMeta.cachedContentTokenCount : 0,
  };

  return {
    drafts: validated.data.drafts,
    usage,
    latencyMs,
    model,
  };
}
