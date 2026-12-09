import { z } from 'zod';
import { buildSlotDraftPrompt } from '../prompts';
import { AiProviderError, type AiBatchRequest } from '../provider';
import {
  BatchDraftGenerationResponseSchema,
  DEFAULT_GROQ_MODEL,
  type AiProviderResult,
} from '../schemas';

export const DEFAULT_GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

export interface GroqChatCompletionBody {
  model: string;
  temperature: number;
  max_tokens: number;
  response_format: { type: 'json_object' };
  messages: Array<{ role: 'system' | 'user'; content: string }>;
}

/**
 * Builds an OpenAI-compatible Chat Completions request body for Groq
 * reusing the shared slot-filling prompt package and output budget.
 */
export function buildGroqChatCompletionBody(
  request: AiBatchRequest,
  model?: string,
  maxOutputTokens = 1800,
): { body: GroqChatCompletionBody; model: string; promptVersion: string } {
  const pkg = buildSlotDraftPrompt(request.cards, request.styleSamples);
  const resolvedModel = (model ?? request.model ?? DEFAULT_GROQ_MODEL).trim() || DEFAULT_GROQ_MODEL;

  return {
    model: resolvedModel,
    promptVersion: pkg.promptVersion,
    body: {
      model: resolvedModel,
      temperature: 0.3,
      max_tokens: maxOutputTokens,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: pkg.systemPrompt },
        { role: 'user', content: pkg.userPrompt },
      ],
    },
  };
}

const GroqErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        message: z.string().optional(),
        type: z.string().optional(),
        code: z.union([z.string(), z.number()]).optional(),
      })
      .passthrough(),
  })
  .passthrough();

const GroqChatResponseSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            message: z
              .object({
                content: z.string().nullable().optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough(),
      )
      .optional(),
    usage: z
      .object({
        prompt_tokens: z.number().optional(),
        completion_tokens: z.number().optional(),
        prompt_tokens_details: z
          .object({
            cached_tokens: z.number().optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

/**
 * Parses and Zod-validates a Groq OpenAI-compatible chat completion response
 * against the same strict BatchDraftGenerationResponseSchema used by Gemini.
 */
export function parseGroqChatCompletionResponse(
  rawPayload: unknown,
  model: string,
  latencyMs: number,
): AiProviderResult {
  if (!rawPayload || typeof rawPayload !== 'object') {
    throw new AiProviderError({
      code: 'invalid_response',
      providerId: 'groq',
      message: 'Groq returned an empty or non-object response.',
    });
  }

  const errorEnvelope = GroqErrorEnvelopeSchema.safeParse(rawPayload);
  if (errorEnvelope.success) {
    const errMeta = errorEnvelope.data.error;
    const rawMsg = errMeta.message ?? 'Unknown Groq API error';
    const codeText = String(errMeta.code ?? errMeta.type ?? '').toLowerCase();
    const isModelError =
      codeText.includes('model_not_found') ||
      codeText.includes('model_decommissioned') ||
      /\bmodel\b.*(not found|invalid|does not exist|decommissioned|unsupported)/i.test(rawMsg);
    const isAuthError =
      codeText.includes('invalid_api_key') ||
      /\b(invalid api key|unauthorized|authentication|invalid_api_key)\b/i.test(rawMsg);

    throw new AiProviderError({
      code: isAuthError ? 'auth_error' : isModelError ? 'invalid_model' : 'invalid_response',
      providerId: 'groq',
      message: `Groq API error: ${rawMsg}`,
      retryable: !isAuthError && !isModelError,
    });
  }

  const parsedEnvelope = GroqChatResponseSchema.safeParse(rawPayload);
  if (!parsedEnvelope.success || !parsedEnvelope.data.choices || parsedEnvelope.data.choices.length === 0) {
    throw new AiProviderError({
      code: 'invalid_response',
      providerId: 'groq',
      message: 'Groq returned an unrecognized chat completion envelope.',
    });
  }

  const content = parsedEnvelope.data.choices[0]?.message?.content?.trim() ?? '';
  if (!content) {
    throw new AiProviderError({
      code: 'invalid_response',
      providerId: 'groq',
      message: 'Groq returned an empty completion.',
    });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(content);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new AiProviderError({
      code: 'invalid_response',
      providerId: 'groq',
      message: `Groq response was not valid JSON: ${reason}`,
    });
  }

  // Normalize single-prospect JSON object cleanly when a 1-item batch omits `{ drafts: [...] }` wrapper
  const normalizedPayload =
    parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson) && !('drafts' in parsedJson)
      ? { drafts: [parsedJson] }
      : parsedJson;

  const validated = BatchDraftGenerationResponseSchema.safeParse(normalizedPayload);
  if (!validated.success) {
    throw new AiProviderError({
      code: 'invalid_response',
      providerId: 'groq',
      message: `Groq JSON did not match DraftGenerationResult schema: ${
        validated.error.issues[0]?.message ?? 'invalid format'
      }`,
    });
  }

  const usage = parsedEnvelope.data.usage;
  return {
    drafts: validated.data.drafts,
    usage: {
      inputTokens: Math.max(0, Math.round(usage?.prompt_tokens ?? 0)),
      outputTokens: Math.max(0, Math.round(usage?.completion_tokens ?? 0)),
      cachedTokens: Math.max(0, Math.round(usage?.prompt_tokens_details?.cached_tokens ?? 0)),
    },
    latencyMs,
    model,
  };
}
