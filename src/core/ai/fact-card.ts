import { isFactOlderThan30Days } from '../evidence/fact-rules';
import type { ServiceRecord } from '../../shared/schemas';
import type { BusinessRecord, FactRecord, OpportunityRecord } from '../../shared/types';
import {
  FactCardSchema,
  type FactCard,
  type FactCardExcludedItem,
  type FactCardFact,
} from './schemas';

export interface BuildFactCardInput {
  business: Pick<BusinessRecord, 'id' | 'displayName' | 'categoryCode' | 'city' | 'countryCode'>;
  websiteClassification: string;
  facts: readonly FactRecord[];
  opportunity?: Pick<
    OpportunityRecord,
    'id' | 'code' | 'title' | 'angle' | 'serviceId' | 'serviceCode' | 'serviceName'
  > | null;
  service?: Pick<ServiceRecord, 'id' | 'code' | 'name'> | null;
  tone?: 'consultative' | 'direct' | 'warm';
  language?: string;
  nowIso: string;
  maxFacts?: number;
}

function parseJsonIds(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
}

function sanitizeScalarText(input: string, maxLen = 140): string {
  // Strip control characters and angle-bracket tags so untrusted site strings cannot inject markup/prompts
  const collapsed = input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (collapsed.length <= maxLen) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLen - 3).trimEnd()}...`;
}

function summarizeFactValue(valueJson: string): string {
  try {
    const parsed: unknown = JSON.parse(valueJson);
    if (typeof parsed === 'string' || typeof parsed === 'number' || typeof parsed === 'boolean') {
      return sanitizeScalarText(String(parsed));
    }
    if (Array.isArray(parsed)) {
      const joined = parsed
        .slice(0, 5)
        .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v)))
        .join(', ');
      return sanitizeScalarText(joined || 'present');
    }
    if (parsed && typeof parsed === 'object') {
      const entries = Object.entries(parsed as Record<string, unknown>)
        .slice(0, 4)
        .map(([k, v]) => `${k}: ${String(v)}`);
      return sanitizeScalarText(entries.join('; ') || 'present');
    }
  } catch {
    // Fall back to raw sanitized string
  }
  return sanitizeScalarText(valueJson);
}

/**
 * Builds the compact, isolated Fact Card (Blueprint Section 4.1) fed to AI drafting.
 * Strictly enforces:
 * - Only verified OR non-conflicting <=30-day observed facts with >= 1 stored evidence ID.
 * - Excludes superseded, rejected, conflicting, stale (>30d), and zero-evidence records.
 * - Caps output to maxFacts (default 4) so AI receives compact factual context only.
 */
export function buildIsolatedFactCard(input: BuildFactCardInput): FactCard {
  const maxFacts = Math.max(1, Math.min(4, input.maxFacts ?? 4));
  const excluded: FactCardExcludedItem[] = [];
  const eligible: Array<{ cardFact: FactCardFact; sortCreatedAt: string }> = [];

  for (const fact of input.facts) {
    if (fact.status === 'superseded') {
      excluded.push({ fact_id: fact.id, key: fact.key, reason: 'superseded' });
      continue;
    }
    if (fact.status === 'rejected') {
      excluded.push({ fact_id: fact.id, key: fact.key, reason: 'rejected' });
      continue;
    }
    if (fact.hasConflict) {
      excluded.push({ fact_id: fact.id, key: fact.key, reason: 'conflict' });
      continue;
    }

    const evidenceIds = parseJsonIds(fact.evidenceIdsJson);
    if (evidenceIds.length === 0) {
      excluded.push({ fact_id: fact.id, key: fact.key, reason: 'missing_evidence' });
      continue;
    }

    if (fact.status !== 'verified' && isFactOlderThan30Days(fact.createdAt, input.nowIso)) {
      excluded.push({ fact_id: fact.id, key: fact.key, reason: 'stale_over_30d' });
      continue;
    }

    const normalizedStatus = fact.status === 'verified' ? 'verified' : 'observed';
    eligible.push({
      cardFact: {
        fact_id: fact.id,
        key: fact.key,
        value: summarizeFactValue(fact.valueJson),
        status: normalizedStatus,
        source_rank: fact.sourceRank,
        evidence_ids: evidenceIds,
        observed_at: fact.createdAt,
        review_badge:
          normalizedStatus === 'verified' ? '[Human Verified]' : '[Observed — Review Needed]',
      },
      sortCreatedAt: fact.createdAt,
    });
  }

  eligible.sort((a, b) => {
    if (a.cardFact.status !== b.cardFact.status) {
      return a.cardFact.status === 'verified' ? -1 : 1;
    }
    if (a.cardFact.source_rank !== b.cardFact.source_rank) {
      return a.cardFact.source_rank - b.cardFact.source_rank;
    }
    return b.sortCreatedAt.localeCompare(a.sortCreatedAt);
  });

  const kept = eligible.slice(0, maxFacts).map((item) => item.cardFact);
  for (const extra of eligible.slice(maxFacts)) {
    excluded.push({
      fact_id: extra.cardFact.fact_id,
      key: extra.cardFact.key,
      reason: 'over_cap',
    });
  }

  const card: FactCard = {
    prospect_id: input.business.id,
    business_name: sanitizeScalarText(input.business.displayName, 120) || 'Business',
    category: sanitizeScalarText(input.business.categoryCode, 60) || 'local_business',
    city: input.business.city ? sanitizeScalarText(input.business.city, 60) : null,
    country_code: input.business.countryCode,
    website_status: input.websiteClassification,
    opportunity_id: input.opportunity?.id ?? null,
    opportunity_code: input.opportunity?.code ?? null,
    opportunity_title: input.opportunity ? sanitizeScalarText(input.opportunity.title, 120) : null,
    opportunity_angle: input.opportunity ? sanitizeScalarText(input.opportunity.angle, 160) : null,
    service_id: input.service?.id ?? input.opportunity?.serviceId ?? null,
    service_code: input.service?.code ?? input.opportunity?.serviceCode ?? null,
    service_name:
      input.service?.name ?? input.opportunity?.serviceName ?? null,
    facts: kept,
    excluded_facts: excluded,
    tone: input.tone ?? 'consultative',
    language: input.language ?? 'en',
  };

  return FactCardSchema.parse(card);
}
