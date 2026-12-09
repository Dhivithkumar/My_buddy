import { computeDeterministicFingerprint } from '../opportunity/validation';
import { buildSanitizedStyleSamples } from './prompts';
import {
  DraftGenerationResultSchema,
  type DraftGenerationResult,
  type FactCard,
} from './schemas';

export interface AiCacheKeyInput {
  factCard: FactCard;
  promptVersion: string;
  model: string;
  styleSamples?: readonly string[];
}

export function buildAiDraftCacheKey(input: AiCacheKeyInput): string {
  const sortedFacts = [...input.factCard.facts]
    .sort((a, b) => a.fact_id.localeCompare(b.fact_id))
    .map((f) => ({
      fact_id: f.fact_id,
      key: f.key,
      value: f.value,
      status: f.status,
      evidence_ids: [...f.evidence_ids].sort(),
    }));
  const sanitizedStyleSamples = buildSanitizedStyleSamples(input.styleSamples ?? [], 2, 80);

  const normalizedPayload = {
    prospect_id: input.factCard.prospect_id,
    business_name: input.factCard.business_name,
    website_status: input.factCard.website_status,
    opportunity_id: input.factCard.opportunity_id,
    opportunity_code: input.factCard.opportunity_code,
    opportunity_angle: input.factCard.opportunity_angle,
    service_code: input.factCard.service_code,
    tone: input.factCard.tone,
    language: input.factCard.language,
    prompt_version: input.promptVersion,
    model: input.model,
    style_samples_hash: computeDeterministicFingerprint(sanitizedStyleSamples),
    facts: sortedFacts,
  };

  return `ai_cache_${computeDeterministicFingerprint(normalizedPayload)}`;
}

export function isCachedDraftStillValid(
  rawResponseJson: string,
  eligibleFactIds: ReadonlySet<string>,
  expectedProspectId: string,
): DraftGenerationResult | null {
  try {
    const parsed: unknown = JSON.parse(rawResponseJson);
    const validated = DraftGenerationResultSchema.safeParse(parsed);
    if (!validated.success) {
      return null;
    }
    const draft = validated.data;
    if (draft.prospect_id !== expectedProspectId) {
      return null;
    }
    if (draft.opener.fact_id !== null && !eligibleFactIds.has(draft.opener.fact_id)) {
      return null;
    }
    if (draft.bridge.fact_id !== null && !eligibleFactIds.has(draft.bridge.fact_id)) {
      return null;
    }
    for (const claim of draft.claims) {
      if (!eligibleFactIds.has(claim.fact_id)) {
        return null;
      }
    }
    return draft;
  } catch {
    return null;
  }
}
