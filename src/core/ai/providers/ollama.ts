import { z } from 'zod';
import { buildSlotDraftPrompt } from '../prompts';
import type { AiBatchRequest } from '../provider';
import {
  BatchDraftGenerationResponseSchema,
  type AiProviderResult,
} from '../schemas';

export const DEFAULT_OLLAMA_ENDPOINT = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_MODEL = 'qwen3:1.7b';
export const OLLAMA_MIN_FREE_RAM_MB = 3072;

export function validateOllamaEndpoint(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Ollama endpoint must be a valid local HTTP URL (e.g. http://127.0.0.1:11434).');
  }
  if (parsed.protocol !== 'http:') {
    throw new Error('Ollama endpoint must use local http:// transport.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('Ollama endpoint must point strictly to localhost or 127.0.0.1.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

const OllamaTagsResponseSchema = z
  .object({
    models: z
      .array(
        z
          .object({
            name: z.string().min(1),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

export function parseOllamaTagsResponse(raw: unknown): string[] {
  const parsed = OllamaTagsResponseSchema.safeParse(raw);
  if (!parsed.success || !parsed.data.models) {
    return [];
  }
  return parsed.data.models.map((m) => m.name);
}

export function buildOllamaOpenAiChatBody(
  request: AiBatchRequest,
  model: string,
): {
  model: string;
  temperature: number;
  max_tokens: number;
  keep_alive: string;
  options: {
    num_ctx: number;
    num_parallel: number;
  };
  response_format: { type: 'json_object' };
  messages: Array<{ role: 'system' | 'user'; content: string }>;
} {
  const pkg = buildSlotDraftPrompt(request.cards, request.styleSamples);
  return {
    model: model.trim() || DEFAULT_OLLAMA_MODEL,
    temperature: 0.3,
    max_tokens: 1600,
    keep_alive: '2m',
    options: {
      num_ctx: 2048,
      num_parallel: 1,
    },
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: pkg.systemPrompt },
      { role: 'user', content: pkg.userPrompt },
    ],
  };
}

const OpenAiChatResponseSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            message: z
              .object({
                content: z.string().optional(),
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
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export function parseOllamaOpenAiChatResponse(
  rawPayload: unknown,
  model: string,
  latencyMs: number,
): AiProviderResult {
  const parsedEnvelope = OpenAiChatResponseSchema.safeParse(rawPayload);
  if (!parsedEnvelope.success) {
    throw new Error('Ollama returned an unrecognized response envelope.');
  }

  const content = parsedEnvelope.data.choices?.[0]?.message?.content?.trim() ?? '';
  if (!content) {
    throw new Error('Ollama returned an empty completion.');
  }

  let jsonObj: unknown;
  try {
    jsonObj = JSON.parse(content);
  } catch {
    throw new Error('Ollama output was not valid JSON.');
  }

  // Handle single-prospect object fallback cleanly if model omitted `{ drafts: [...] }` wrapper
  const normalizedObj =
    jsonObj && typeof jsonObj === 'object' && !Array.isArray(jsonObj) && !('drafts' in jsonObj)
      ? { drafts: [jsonObj] }
      : jsonObj;

  const validated = BatchDraftGenerationResponseSchema.safeParse(normalizedObj);
  if (!validated.success) {
    throw new Error(`Ollama output failed schema validation: ${validated.error.issues[0]?.message ?? 'invalid format'}`);
  }

  return {
    drafts: validated.data.drafts,
    usage: {
      inputTokens: Math.max(0, Math.round(parsedEnvelope.data.usage?.prompt_tokens ?? 0)),
      outputTokens: Math.max(0, Math.round(parsedEnvelope.data.usage?.completion_tokens ?? 0)),
      cachedTokens: 0,
    },
    latencyMs,
    model,
  };
}

