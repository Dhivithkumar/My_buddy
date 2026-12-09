import {
  DraftGenerationResultSchema,
  type DraftGenerationResult,
  type FactCard,
} from './schemas';

export const DEFAULT_AI_BATCH_SIZE = 5;

export function computeBatchMaxOutputTokens(
  batchSize: number,
  perItemTokens = 220,
  baseOverheadTokens = 120,
  minTokens = 320,
  maxTokens = 1800,
): number {
  const safeCount = Math.max(1, Math.floor(batchSize));
  const estimated = baseOverheadTokens + safeCount * perItemTokens;
  return Math.max(minTokens, Math.min(maxTokens, estimated));
}

export function chunkProspectCards(
  cards: readonly FactCard[],
  maxBatchSize = DEFAULT_AI_BATCH_SIZE,
): FactCard[][] {
  const size = Math.max(1, Math.min(DEFAULT_AI_BATCH_SIZE, Math.floor(maxBatchSize)));
  const chunks: FactCard[][] = [];
  for (let i = 0; i < cards.length; i += size) {
    chunks.push(cards.slice(i, i + size));
  }
  return chunks;
}

export interface BatchValidationSummary {
  validByProspectId: Map<string, DraftGenerationResult>;
  invalidByProspectId: Map<string, string[]>;
  missingProspectIds: string[];
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

/**
 * Validates raw batch outputs item-by-item against the requested FactCards.
 * Cross-prospect fact IDs, fabricated fact IDs, duplicates, or oversized subjects
 * mark only the offending prospect invalid without tainting valid siblings.
 */
export function validateAndMapBatchResults(
  requestedCards: readonly FactCard[],
  rawItems: readonly unknown[],
): BatchValidationSummary {
  const cardById = new Map(requestedCards.map((card) => [card.prospect_id, card]));
  const validByProspectId = new Map<string, DraftGenerationResult>();
  const invalidByProspectId = new Map<string, string[]>();

  for (const rawItem of rawItems) {
    const parsed = DraftGenerationResultSchema.safeParse(rawItem);
    if (!parsed.success) {
      const candidateId =
        rawItem && typeof rawItem === 'object' && 'prospect_id' in rawItem
          ? String((rawItem as { prospect_id: unknown }).prospect_id)
          : null;
      if (candidateId && cardById.has(candidateId) && !validByProspectId.has(candidateId)) {
        invalidByProspectId.set(candidateId, [parsed.error.message]);
      }
      continue;
    }

    const draft = parsed.data;
    const card = cardById.get(draft.prospect_id);
    if (!card) {
      // Unknown prospect_id returned by model — ignore safely
      continue;
    }

    if (validByProspectId.has(draft.prospect_id)) {
      // Duplicate output for the same prospect_id — keep first valid occurrence, ignore duplicates
      continue;
    }

    const errors: string[] = [];
    const allowedFactIds = new Set(card.facts.map((f) => f.fact_id));

    if (countWords(draft.subject) > 8) {
      errors.push('Subject exceeds 8-word concise limit.');
    }

    if (draft.opener.fact_id !== null && !allowedFactIds.has(draft.opener.fact_id)) {
      errors.push(`Opener cites unknown or cross-prospect fact_id: ${draft.opener.fact_id}`);
    }
    if (draft.bridge.fact_id !== null && !allowedFactIds.has(draft.bridge.fact_id)) {
      errors.push(`Bridge cites unknown or cross-prospect fact_id: ${draft.bridge.fact_id}`);
    }

    for (const claim of draft.claims) {
      if (!allowedFactIds.has(claim.fact_id)) {
        errors.push(`Claim cites unknown or cross-prospect fact_id: ${claim.fact_id}`);
      }
    }

    if (card.facts.length === 0 && (draft.claims.length > 0 || draft.opener.fact_id || draft.bridge.fact_id)) {
      errors.push('Prospect has zero eligible facts; draft cannot cite fact claims.');
    }

    if (errors.length > 0) {
      invalidByProspectId.set(draft.prospect_id, errors);
      continue;
    }

    validByProspectId.set(draft.prospect_id, draft);
  }

  const missingProspectIds: string[] = [];
  for (const card of requestedCards) {
    if (!validByProspectId.has(card.prospect_id) && !invalidByProspectId.has(card.prospect_id)) {
      missingProspectIds.push(card.prospect_id);
    }
  }

  return {
    validByProspectId,
    invalidByProspectId,
    missingProspectIds,
  };
}
