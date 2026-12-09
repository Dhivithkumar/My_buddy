import { chunkProspectCards, DEFAULT_AI_BATCH_SIZE, validateAndMapBatchResults } from './batch';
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
    factIds?: readonly string[];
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
      styleSamples: input.styleSamples,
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
    const chunks = chunkProspectCards(uncachedCards, input.maxBatchSize ?? DEFAULT_AI_BATCH_SIZE);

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
              styleSamples: input.styleSamples,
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

        const recordValidOutcome = (params: {
          card: FactCard;
          draft: DraftGenerationResult;
          effectiveModel: string;
          inputTokens: number;
          outputTokens: number;
          latencyMs: number;
        }): void => {
          const cacheKey = buildAiDraftCacheKey({
            factCard: params.card,
            promptVersion: PROMPT_VERSION,
            model: params.effectiveModel,
            styleSamples: input.styleSamples,
          });
          input.cacheStore?.set({
            cacheKey,
            prospectId: params.card.prospect_id,
            factIds: params.card.facts.map((f) => f.fact_id),
            promptVersion: PROMPT_VERSION,
            model: params.effectiveModel,
            provider: activeProvider.id,
            responseJson: JSON.stringify(params.draft),
          });
          outcomeByProspect.set(params.card.prospect_id, {
            prospectId: params.card.prospect_id,
            cacheKey,
            cacheHit: false,
            source: resolveOutcomeSource(activeProvider.id),
            modelUsed: params.effectiveModel,
            result: params.draft,
            conclusion: buildConclusion({
              card: params.card,
              provider: activeProvider.id,
              model: params.effectiveModel,
              result: params.draft,
              conclusionType: 'outreach_draft_slots',
              inputTokens: params.inputTokens,
              outputTokens: params.outputTokens,
              latencyMs: params.latencyMs,
              cacheHit: false,
            }),
            validationErrors: [],
          });
        };

        const runHalfBatchRepair = async (failedCards: readonly FactCard[]): Promise<FactCard[]> => {
          const subBatches: FactCard[][] =
            failedCards.length <= 1
              ? [[...failedCards]]
              : [
                  failedCards.slice(0, Math.ceil(failedCards.length / 2)),
                  failedCards.slice(Math.ceil(failedCards.length / 2)),
                ];

          const stillFailed: FactCard[] = [];
          for (const subBatch of subBatches) {
            if (subBatch.length === 0) {
              continue;
            }
            if (input.signal?.aborted) {
              throw new AiProviderError({
                code: 'cancelled',
                providerId: activeProvider.id,
                message: 'AI draft generation cancelled',
                retryable: false,
              });
            }
            try {
              cloudCalls += 1;
              const repairResp = await activeProvider.generateBatchDrafts({
                cards: subBatch,
                styleSamples: input.styleSamples,
                model: modelForProvider,
                signal: input.signal,
              });
              totalInputTokens += repairResp.usage.inputTokens;
              totalOutputTokens += repairResp.usage.outputTokens;
              const repairCheck = validateAndMapBatchResults(subBatch, repairResp.drafts);
              const avgSubIn = Math.round(repairResp.usage.inputTokens / Math.max(1, subBatch.length));
              const avgSubOut = Math.round(repairResp.usage.outputTokens / Math.max(1, subBatch.length));
              const effectiveModel = repairResp.model || modelForProvider;

              for (const card of subBatch) {
                const repaired = repairCheck.validByProspectId.get(card.prospect_id);
                if (repaired) {
                  recordValidOutcome({
                    card,
                    draft: repaired,
                    effectiveModel,
                    inputTokens: avgSubIn,
                    outputTokens: avgSubOut,
                    latencyMs: repairResp.latencyMs,
                  });
                } else {
                  const subErrs = repairCheck.invalidByProspectId.get(card.prospect_id) ?? [
                    'Prospect omitted from half-batch repair response.',
                  ];
                  const prev = errorsByProspect.get(card.prospect_id) ?? [];
                  errorsByProspect.set(card.prospect_id, [...prev, ...subErrs]);
                  stillFailed.push(card);
                }
              }
            } catch (repairErr) {
              const info = classifyProviderFailure(repairErr, activeProvider.id);
              if (info.cancelled || input.signal?.aborted) {
                throw repairErr;
              }
              stillFailed.push(...subBatch);
            }
          }
          return stillFailed;
        };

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

          const failedCards: FactCard[] = [];

          for (const card of remainingCards) {
            const valid = checked.validByProspectId.get(card.prospect_id);
            if (valid) {
              recordValidOutcome({
                card,
                draft: valid,
                effectiveModel: response.model || modelForProvider,
                inputTokens: avgInput,
                outputTokens: avgOutput,
                latencyMs: response.latencyMs,
              });
              continue;
            }

            const itemErrors = checked.invalidByProspectId.get(card.prospect_id) ?? [
              'Prospect omitted from batch response.',
            ];
            const prevErrors = errorsByProspect.get(card.prospect_id) ?? [];
            errorsByProspect.set(card.prospect_id, [...prevErrors, ...itemErrors]);
            failedCards.push(card);
          }

          if (failedCards.length > 0 && input.allowRepairRetry !== false && remainingCards.length > 1) {
            remainingCards = await runHalfBatchRepair(failedCards);
          } else {
            remainingCards = failedCards;
          }
        } catch (err) {
          const info = classifyProviderFailure(err, activeProvider.id);
          if (info.cancelled || input.signal?.aborted) {
            throw err;
          }

          // Bounded half-batch repair (max 2 sub-batches) for malformed AI JSON / schema responses
          if (info.code === 'invalid_response' && input.allowRepairRetry !== false && remainingCards.length > 1) {
            remainingCards = await runHalfBatchRepair(remainingCards);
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
