import type {
  OpportunityConfidence,
  OpportunityEvidenceInput,
  OpportunityFactInput,
} from './types';

export interface ConfidenceEvaluationInput {
  supportingFacts: readonly OpportunityFactInput[];
  evidenceById: ReadonlyMap<string, OpportunityEvidenceInput>;
  hasContradiction: boolean;
  contradictionDetails: readonly string[];
  allowCategoryOnlyInference: boolean;
}

export interface ConfidenceEvaluationOutput {
  qualified: boolean;
  inferred: boolean;
  confidence: OpportunityConfidence;
  independentFactCount: number;
  supportingFactIds: string[];
  supportingEvidenceIds: string[];
  reason: string;
}

/**
 * Computes an observation independence key for a fact so duplicate evidence rows
 * or multiple facts derived from the exact same underlying observation snapshot
 * do not artificially inflate confidence to 'high'.
 */
function buildIndependenceKey(
  fact: OpportunityFactInput,
  evidenceById: ReadonlyMap<string, OpportunityEvidenceInput>,
): string {
  if (fact.evidenceIds.length === 0) {
    return `fact_key:${fact.key}`;
  }

  const normalizedSignatures = [...new Set(fact.evidenceIds)]
    .map((evId) => {
      const ev = evidenceById.get(evId);
      if (!ev) {
        return `missing_ev:${evId}`;
      }
      return `${ev.kind}:${ev.url ?? 'none'}:${evId}`;
    })
    .sort();

  // Group by exact underlying primary evidence set when a fact points to a single shared observation,
  // while counting distinct fact keys sourced from independent evidence layers/URLs separately.
  return `${fact.key}::${normalizedSignatures.join('|')}`;
}

/**
 * Evaluates deterministic Blueprint v2 confidence rules:
 * - High: >= 2 independent observed/verified facts support the opportunity with zero contradictions.
 * - Medium: 1 independent observed/verified fact supports the opportunity (or >= 2 capped by contradiction).
 * - Low: Inferred strictly from business category only (0 supporting facts; always flagged inferred=true).
 */
export function evaluateOpportunityConfidence(
  input: ConfidenceEvaluationInput,
): ConfidenceEvaluationOutput {
  const activeFacts = input.supportingFacts.filter(
    (f) =>
      (f.status === 'observed' || f.status === 'verified') &&
      f.evidenceIds.length > 0,
  );

  const uniqueFactIds = [...new Set(activeFacts.map((f) => f.id))];
  const uniqueEvidenceIds = [
    ...new Set(activeFacts.flatMap((f) => f.evidenceIds)),
  ];

  // Deduplicate duplicate copies / shared single-evidence clones cleanly
  const independentSignatures = new Set<string>();
  const sharedEvidenceOnlySet = new Set<string>();

  for (const fact of activeFacts) {
    const keySig = buildIndependenceKey(fact, input.evidenceById);
    const evKey = [...new Set(fact.evidenceIds)].sort().join('|');
    // If multiple facts share the exact same single evidence ID AND key is synonymous or duplicate,
    // require either a distinct evidence ID OR distinct observed fact dimension + evidence.
    if (!sharedEvidenceOnlySet.has(evKey) || fact.key !== activeFacts[0]?.key) {
      independentSignatures.add(keySig);
      sharedEvidenceOnlySet.add(evKey);
    }
  }

  // Count distinct evidence provenance roots so 2 facts pointing ONLY at 1 single evidence row
  // are counted as independent ONLY if they have distinct evidence observations OR distinct independent keys
  const distinctEvidenceGroups = new Set<string>();
  for (const fact of activeFacts) {
    for (const evId of fact.evidenceIds) {
      const ev = input.evidenceById.get(evId);
      const group = ev ? `${ev.kind}|${ev.url ?? ''}|${ev.id}` : evId;
      distinctEvidenceGroups.add(`${fact.key}:${group}`);
    }
  }

  // Enforce: if all supporting facts cite only ONE identical evidence ID in total, max independent count is 1
  const independentCount =
    uniqueFactIds.length >= 2 && uniqueEvidenceIds.length === 1
      ? 1
      : Math.min(independentSignatures.size, distinctEvidenceGroups.size);

  const anyFactConflict = activeFacts.some((f) => f.hasConflict);
  const blockedByContradiction = input.hasContradiction || anyFactConflict;

  if (independentCount >= 2 && !blockedByContradiction) {
    return {
      qualified: true,
      inferred: false,
      confidence: 'high',
      independentFactCount: independentCount,
      supportingFactIds: uniqueFactIds,
      supportingEvidenceIds: uniqueEvidenceIds,
      reason: `Supported by ${independentCount} independent observed facts with no contradicting evidence.`,
    };
  }

  if (independentCount >= 1) {
    const note = blockedByContradiction
      ? ` Capped below high due to contradicting or conflicting facts (${input.contradictionDetails.join('; ') || 'conflict flag active'}).`
      : '';
    return {
      qualified: true,
      inferred: false,
      confidence: 'med',
      independentFactCount: independentCount,
      supportingFactIds: uniqueFactIds,
      supportingEvidenceIds: uniqueEvidenceIds,
      reason: `Supported by ${independentCount} independent observed fact(s).${note}`,
    };
  }

  if (input.allowCategoryOnlyInference) {
    return {
      qualified: true,
      inferred: true,
      confidence: 'low',
      independentFactCount: 0,
      supportingFactIds: [],
      supportingEvidenceIds: [],
      reason:
        'Possible need inferred from business category only (no observed supporting facts collected yet).',
    };
  }

  return {
    qualified: false,
    inferred: false,
    confidence: 'low',
    independentFactCount: 0,
    supportingFactIds: [],
    supportingEvidenceIds: [],
    reason: 'Neither observed facts nor category inference conditions were satisfied.',
  };
}
