import { chunkProspectCards, validateAndMapBatchResults } from './batch';
import { buildAiDraftCacheKey, isCachedDraftStillValid } from './cache';
import { generateDeterministicTemplateDraft } from './fallback';
import { AiProviderError, redactAiSecrets, type AiProviderAdapter } from './provider';
import {
  DEFAULT_GEMINI_MODEL,
  PROMPT_VERSION,
  type AiConclusionInput,
  type AiProviderErrorRecord,
  type DraftGenerationResult,
  type DraftOutcomeSource,
  type FactCard,
  type ProspectDraftOutcome,
} from './schemas';

export interface AiCacheStore {
  get(cacheKey: string): string | null;
  set(entry: {
    cacheKey: string;
    prospectId: string;
    promptVersion: string;
    model: string;
    provider?: string;
    responseJson: string;
  }): void;
}

export interface RouteDraftsInput {
  cards: readonly FactCard[];
  styleSamples: readonly string[];
  provider: AiProviderAdapter | null;
  providers?: readonly AiProviderAdapter[];
  aiEnabled: boolean;
  preferredModel?: string;
  cacheStore?: AiCacheStore | null;
  maxBatchSize?: number;
  allowRepairRetry?: boolean;
  signal?: AbortSignal;
}

export interface RouteDraftsOutput {
  outcomes: ProspectDraftOutcome[];
  totalInputTokens: number;
  totalOutputTokens: number;
  cacheHits: number;
  cloudCalls: number;
  fallbackCount: number;
  providerErrors: AiProviderErrorRecord[];
}

function buildConclusion(params: {
  card: FactCard;
  provider: string;
  model: string;
  result: DraftGenerationResult;
  conclusionType: 'outreach_draft_slots' | 'template_fallback';
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  cacheHit: boolean;
}): AiConclusionInput {
  return {
    businessId: params.card.prospect_id,
    opportunityId: params.card.opportunity_id,
    provider: params.provider,
    model: params.model,
    promptVersion: PROMPT_VERSION,
    conclusionType: params.conclusionType,
    payloadJson: JSON.stringify(params.result),
    inputTokens: params.inputTokens,
    outputTokens: params.outputTokens,
    latencyMs: params.latencyMs,
    cacheHit: params.cacheHit,
  };
}

function resolveOutcomeSource(providerId: string): DraftOutcomeSource {
  switch (providerId) {
    case 'groq':
      return 'cloud_groq';
    case 'ollama':
      return 'local_ollama';
    default:
      return 'cloud_gemini';
  }
}

function classifyProviderFailure(err: unknown, providerId: string): AiProviderErrorRecord & { stopSwitching: boolean; cancelled: boolean } {
  if (err instanceof AiProviderError) {
    return {
      provider: err.providerId || providerId,
      code: err.code,
      message: redactAiSecrets(err.message),
      retryable: err.retryable,
      stopSwitching: err.code === 'auth_error' || err.code === 'invalid_model',
      cancelled: err.code === 'cancelled',
    };
  }
  const rawMessage = err instanceof Error ? err.message : String(err);
  const message = redactAiSecrets(rawMessage);
  const cancelled = err instanceof Error && err.name === 'AbortError';
  return {
    provider: providerId,
    code: cancelled ? 'cancelled' : 'provider_error',
    message,
    retryable: !cancelled,
    stopSwitching: false,
    cancelled,
  };
}

/**
 * Coordinates cache lookup, <=10-prospect batching across deterministic priority
 * providers (Gemini -> Groq -> optional Ollama), per-item validation, bounded
 * repair retry, and deterministic template fallback.
 */
export async function routeProspectDrafts(input: RouteDraftsInput): Promise<RouteDraftsOutput> {
  const providerChain: AiProviderAdapter[] =
    input.providers && input.providers.length > 0
      ? [...input.providers]
      : input.provider
        ? [input.provider]
        : [];
  const primaryProvider = providerChain[0] ?? input.provider ?? null;
  const primaryModel = (input.preferredModel ?? primaryProvider?.model ?? DEFAULT_GEMINI_MODEL).trim();
  const outcomeByProspect = new Map<string, ProspectDraftOutcome>();
  const cacheKeys = new Map<string, string>();
  const uncachedCards: FactCard[] = [];
  const providerErrors: AiProviderErrorRecord[] = [];

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let cacheHits = 0;
  let cloudCalls = 0;
  let fallbackCount = 0;

  for (const card of input.cards) {
    const cacheKey = buildAiDraftCacheKey({
      factCard: card,
      promptVersion: PROMPT_VERSION,
      model: primaryModel,
    });
    cacheKeys.set(card.prospect_id, cacheKey);

    if (input.cacheStore) {
      const cachedRaw = input.cacheStore.get(cacheKey);
      if (cachedRaw) {
        const eligibleIds = new Set(card.facts.map((f) => f.fact_id));
        const validCached = isCachedDraftStillValid(cachedRaw, eligibleIds, card.prospect_id);
        if (validCached) {
          cacheHits += 1;
          outcomeByProspect.set(card.prospect_id, {
            prospectId: card.prospect_id,
            cacheKey,
            cacheHit: true,
            source: 'cache',
            modelUsed: primaryModel,
            result: validCached,
            conclusion: buildConclusion({
              card,
              provider: primaryProvider?.id ?? 'gemini',
              model: primaryModel,
              result: validCached,
              conclusionType: 'outreach_draft_slots',
              inputTokens: 0,
              outputTokens: 0,
              latencyMs: 0,
              cacheHit: true,
            }),
            validationErrors: [],
          });
          continue;
        }
      }
    }

    uncachedCards.push(card);
  }

  const canUseAi = Boolean(input.aiEnabled && providerChain.length > 0);

  if (canUseAi && uncachedCards.length > 0) {
    const chunks = chunkProspectCards(uncachedCards, input.maxBatchSize ?? 10);

    for (const chunk of chunks) {
      if (input.signal?.aborted) {
        throw new AiProviderError({
          code: 'cancelled',
          providerId: primaryProvider?.id ?? 'router',
          message: 'AI draft generation cancelled',
          retryable: false,
        });
      }

      let remainingCards: FactCard[] = [...chunk];
      const errorsByProspect = new Map<string, string[]>();

      for (let pIdx = 0; pIdx < providerChain.length && remainingCards.length > 0; pIdx++) {
        if (input.signal?.aborted) {
          throw new AiProviderError({
            code: 'cancelled',
            providerId: providerChain[pIdx]?.id ?? 'router',
            message: 'AI draft generation cancelled',
            retryable: false,
          });
        }

        const activeProvider = providerChain[pIdx]!;
        const modelForProvider =
          pIdx === 0 && input.preferredModel?.trim()
            ? input.preferredModel.trim()
            : activeProvider.model;

        // Check fallback provider cache before making network call if its model differs from primary
        if (input.cacheStore && modelForProvider !== primaryModel) {
          const stillNeedNetwork: FactCard[] = [];
          for (const card of remainingCards) {
            const pCacheKey = buildAiDraftCacheKey({
              factCard: card,
              promptVersion: PROMPT_VERSION,
              model: modelForProvider,
            });
            const cachedRaw = input.cacheStore.get(pCacheKey);
            if (cachedRaw) {
              const eligibleIds = new Set(card.facts.map((f) => f.fact_id));
              const validCached = isCachedDraftStillValid(cachedRaw, eligibleIds, card.prospect_id);
              if (validCached) {
                cacheHits += 1;
                outcomeByProspect.set(card.prospect_id, {
                  prospectId: card.prospect_id,
                  cacheKey: pCacheKey,
                  cacheHit: true,
                  source: 'cache',
                  modelUsed: modelForProvider,
                  result: validCached,
                  conclusion: buildConclusion({
                    card,
                    provider: activeProvider.id,
                    model: modelForProvider,
                    result: validCached,
                    conclusionType: 'outreach_draft_slots',
                    inputTokens: 0,
                    outputTokens: 0,
                    latencyMs: 0,
                    cacheHit: true,
                  }),
                  validationErrors: [],
                });
                continue;
              }
            }
            stillNeedNetwork.push(card);
          }
          remainingCards = stillNeedNetwork;
          if (remainingCards.length === 0) {
            break;
          }
        }

        try {
          cloudCalls += 1;
          const response = await activeProvider.generateBatchDrafts({
            cards: remainingCards,
            styleSamples: input.styleSamples,
            model: modelForProvider,
            signal: input.signal,
          });
          totalInputTokens += response.usage.inputTokens;
          totalOutputTokens += response.usage.outputTokens;

          const checked = validateAndMapBatchResults(remainingCards, response.drafts);
          const avgInput = Math.round(
            response.usage.inputTokens / Math.max(1, remainingCards.length),
          );
          const avgOutput = Math.round(
            response.usage.outputTokens / Math.max(1, remainingCards.length),
          );

          const nextRemaining: FactCard[] = [];

          for (const card of remainingCards) {
            const valid = checked.validByProspectId.get(card.prospect_id);
            if (valid) {
              const effectiveModel = response.model || modelForProvider;
              const cacheKey = buildAiDraftCacheKey({
                factCard: card,
                promptVersion: PROMPT_VERSION,
                model: effectiveModel,
              });
              input.cacheStore?.set({
                cacheKey,
                prospectId: card.prospect_id,
                promptVersion: PROMPT_VERSION,
                model: effectiveModel,
                provider: activeProvider.id,
                responseJson: JSON.stringify(valid),
              });
              outcomeByProspect.set(card.prospect_id, {
                prospectId: card.prospect_id,
                cacheKey,
                cacheHit: false,
                source: resolveOutcomeSource(activeProvider.id),
                modelUsed: effectiveModel,
                result: valid,
                conclusion: buildConclusion({
                  card,
                  provider: activeProvider.id,
                  model: effectiveModel,
                  result: valid,
                  conclusionType: 'outreach_draft_slots',
                  inputTokens: avgInput,
                  outputTokens: avgOutput,
                  latencyMs: response.latencyMs,
                  cacheHit: false,
                }),
                validationErrors: [],
              });
              continue;
            }

            const itemErrors = checked.invalidByProspectId.get(card.prospect_id) ?? [
              'Prospect omitted from batch response.',
            ];
            const prevErrors = errorsByProspect.get(card.prospect_id) ?? [];
            errorsByProspect.set(card.prospect_id, [...prevErrors, ...itemErrors]);

            let repairedOk = false;
            if (input.allowRepairRetry !== false && remainingCards.length > 1) {
              try {
                cloudCalls += 1;
                const repairResp = await activeProvider.generateBatchDrafts({
                  cards: [card],
                  styleSamples: input.styleSamples,
                  model: modelForProvider,
                  signal: input.signal,
                });
                totalInputTokens += repairResp.usage.inputTokens;
                totalOutputTokens += repairResp.usage.outputTokens;
                const repairCheck = validateAndMapBatchResults([card], repairResp.drafts);
                const repaired = repairCheck.validByProspectId.get(card.prospect_id);
                if (repaired) {
                  const effectiveModel = repairResp.model || modelForProvider;
                  const cacheKey = buildAiDraftCacheKey({
                    factCard: card,
                    promptVersion: PROMPT_VERSION,
                    model: effectiveModel,
                  });
                  input.cacheStore?.set({
                    cacheKey,
                    prospectId: card.prospect_id,
                    promptVersion: PROMPT_VERSION,
                    model: effectiveModel,
                    provider: activeProvider.id,
                    responseJson: JSON.stringify(repaired),
                  });
                  outcomeByProspect.set(card.prospect_id, {
                    prospectId: card.prospect_id,
                    cacheKey,
                    cacheHit: false,
                    source: resolveOutcomeSource(activeProvider.id),
                    modelUsed: effectiveModel,
                    result: repaired,
                    conclusion: buildConclusion({
                      card,
                      provider: activeProvider.id,
                      model: effectiveModel,
                      result: repaired,
                      conclusionType: 'outreach_draft_slots',
                      inputTokens: repairResp.usage.inputTokens,
                      outputTokens: repairResp.usage.outputTokens,
                      latencyMs: repairResp.latencyMs,
                      cacheHit: false,
                    }),
                    validationErrors: [],
                  });
                  repairedOk = true;
                }
              } catch (repairErr) {
                const info = classifyProviderFailure(repairErr, activeProvider.id);
                if (info.cancelled || input.signal?.aborted) {
                  throw repairErr;
                }
              }
            }

            if (!repairedOk) {
              nextRemaining.push(card);
            }
          }

          remainingCards = nextRemaining;
        } catch (err) {
          const info = classifyProviderFailure(err, activeProvider.id);
          if (info.cancelled || input.signal?.aborted) {
            throw err;
          }

          // One bounded repair attempt for malformed AI JSON / schema responses
          if (info.code === 'invalid_response' && input.allowRepairRetry !== false && remainingCards.length > 1) {
            const recoveredByRepair: FactCard[] = [];
            for (const card of remainingCards) {
              try {
                cloudCalls += 1;
                const repairResp = await activeProvider.generateBatchDrafts({
                  cards: [card],
                  styleSamples: input.styleSamples,
                  model: modelForProvider,
                  signal: input.signal,
                });
                totalInputTokens += repairResp.usage.inputTokens;
                totalOutputTokens += repairResp.usage.outputTokens;
                const repairCheck = validateAndMapBatchResults([card], repairResp.drafts);
                const valid = repairCheck.validByProspectId.get(card.prospect_id);
                if (valid) {
                  const effectiveModel = repairResp.model || modelForProvider;
                  const cacheKey = buildAiDraftCacheKey({
                    factCard: card,
                    promptVersion: PROMPT_VERSION,
                    model: effectiveModel,
                  });
                  input.cacheStore?.set({
                    cacheKey,
                    prospectId: card.prospect_id,
                    promptVersion: PROMPT_VERSION,
                    model: effectiveModel,
                    provider: activeProvider.id,
                    responseJson: JSON.stringify(valid),
                  });
                  outcomeByProspect.set(card.prospect_id, {
                    prospectId: card.prospect_id,
                    cacheKey,
                    cacheHit: false,
                    source: resolveOutcomeSource(activeProvider.id),
                    modelUsed: effectiveModel,
                    result: valid,
                    conclusion: buildConclusion({
                      card,
                      provider: activeProvider.id,
                      model: effectiveModel,
                      result: valid,
                      conclusionType: 'outreach_draft_slots',
                      inputTokens: repairResp.usage.inputTokens,
                      outputTokens: repairResp.usage.outputTokens,
                      latencyMs: repairResp.latencyMs,
                      cacheHit: false,
                    }),
                    validationErrors: [],
                  });
                  recoveredByRepair.push(card);
                }
              } catch {
                // Keep card for next fallback provider / deterministic template
              }
            }
            if (recoveredByRepair.length > 0) {
              const recoveredSet = new Set(recoveredByRepair.map((c) => c.prospect_id));
              remainingCards = remainingCards.filter((c) => !recoveredSet.has(c.prospect_id));
            }
          }

          providerErrors.push({
            provider: info.provider,
            code: info.code,
            message: info.message,
            retryable: info.retryable,
          });
          for (const card of remainingCards) {
            const prev = errorsByProspect.get(card.prospect_id) ?? [];
            errorsByProspect.set(card.prospect_id, [
              ...prev,
              `${info.provider} failed (${info.code}): ${info.message}`,
            ]);
          }

          // Do not endlessly switch cloud providers on invalid API credentials or invalid model IDs
          if (info.stopSwitching) {
            break;
          }
        }
      }

      for (const card of remainingCards) {
        fallbackCount += 1;
        const fallbackResult = generateDeterministicTemplateDraft(card);
        outcomeByProspect.set(card.prospect_id, {
          prospectId: card.prospect_id,
          cacheKey: cacheKeys.get(card.prospect_id)!,
          cacheHit: false,
          source: 'template_fallback',
          modelUsed: 'deterministic-template-v1',
          result: fallbackResult,
          conclusion: buildConclusion({
            card,
            provider: 'template',
            model: 'deterministic-template-v1',
            result: fallbackResult,
            conclusionType: 'template_fallback',
            inputTokens: 0,
            outputTokens: 0,
            latencyMs: 0,
            cacheHit: false,
          }),
          validationErrors: errorsByProspect.get(card.prospect_id) ?? [
            'AI output rejected; used template fallback.',
          ],
        });
      }
    }
  } else {
    for (const card of uncachedCards) {
      fallbackCount += 1;
      const fallbackResult = generateDeterministicTemplateDraft(card);
      outcomeByProspect.set(card.prospect_id, {
        prospectId: card.prospect_id,
        cacheKey: cacheKeys.get(card.prospect_id)!,
        cacheHit: false,
        source: 'template_fallback',
        modelUsed: 'deterministic-template-v1',
        result: fallbackResult,
        conclusion: buildConclusion({
          card,
          provider: 'template',
          model: 'deterministic-template-v1',
          result: fallbackResult,
          conclusionType: 'template_fallback',
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: 0,
          cacheHit: false,
        }),
        validationErrors: input.aiEnabled ? ['No AI provider configured; used template fallback.'] : [],
      });
    }
  }

  return {
    outcomes: input.cards.map((card) => outcomeByProspect.get(card.prospect_id)!),
    totalInputTokens,
    totalOutputTokens,
    cacheHits,
    cloudCalls,
    fallbackCount,
    providerErrors,
  };
}
