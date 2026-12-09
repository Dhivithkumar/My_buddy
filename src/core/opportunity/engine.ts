import type { PlaybookRecord, ServiceRecord } from '../../shared/schemas';
import { matchPlaybookRule } from './matcher';
import {
  convertServiceOpportunityRulesToPlaybookRules,
  resolveUnboundRuleService,
  type ServiceOpportunityRuleRecord,
} from './service-rules-matrix';
import type {
  OpportunityBusinessInput,
  OpportunityCandidateResult,
  OpportunityEvidenceInput,
  OpportunityFactInput,
} from './types';

export interface OpportunityEngineInput {
  business: OpportunityBusinessInput;
  playbook: PlaybookRecord | null;
  activeServices: readonly ServiceRecord[];
  campaignServiceCodes?: readonly string[];
  serviceOpportunityRules?: readonly ServiceOpportunityRuleRecord[];
  activeFacts: readonly OpportunityFactInput[];
  evidence: readonly OpportunityEvidenceInput[];
  currentYear?: number;
}

export interface OpportunityEngineOutput {
  opportunities: OpportunityCandidateResult[];
  skippedReason?: string;
}

/**
 * Evaluates a single business against its applicable category playbook deterministically.
 * Guarantees unique rules, valid active service associations, and zero fabricated facts.
 */
export function evaluateBusinessOpportunities(
  input: OpportunityEngineInput,
): OpportunityEngineOutput {
  const { business, playbook, activeServices, campaignServiceCodes, activeFacts, evidence } = input;

  if (!playbook) {
    return {
      opportunities: [],
      skippedReason: `No valid playbook found for category "${business.categoryCode}"`,
    };
  }

  if (playbook.validationErrors.length > 0) {
    return {
      opportunities: [],
      skippedReason: `Playbook "${playbook.categoryCode}" has validation errors: ${playbook.validationErrors.join('; ')}`,
    };
  }

  const activeServiceByCode = new Map(
    activeServices.filter((s) => s.active).map((s) => [s.code, s]),
  );

  const evidenceById = new Map(evidence.map((e) => [e.id, e]));
  const dedupedByCode = new Map<string, OpportunityCandidateResult>();

  const dynamicServiceRules =
    input.serviceOpportunityRules && input.serviceOpportunityRules.length > 0
      ? convertServiceOpportunityRulesToPlaybookRules(
          input.serviceOpportunityRules,
          activeServiceByCode,
          campaignServiceCodes,
        )
      : [];

  for (const rule of [...playbook.rules.rules, ...dynamicServiceRules]) {
    let resolvedService: ServiceRecord | null = null;
    if (rule.serviceCode) {
      resolvedService = activeServiceByCode.get(rule.serviceCode) ?? null;
      // Skip explicit rule targeting an inactive/unknown catalog service
      if (!resolvedService) {
        continue;
      }
    } else {
      resolvedService = resolveUnboundRuleService(
        rule,
        activeServiceByCode,
        campaignServiceCodes,
      );
    }

    const matched = matchPlaybookRule({
      rule,
      playbookCategory: playbook.categoryCode,
      playbookVersion: playbook.version,
      business,
      activeFacts,
      evidenceById,
      resolvedServiceId: resolvedService?.id ?? null,
      resolvedServiceCode: resolvedService?.code ?? null,
      currentYear: input.currentYear,
    });

    if (matched && !dedupedByCode.has(matched.code)) {
      dedupedByCode.set(matched.code, matched);
    }
  }

  const confidenceOrder = { high: 3, med: 2, low: 1 } as const;
  const sorted = [...dedupedByCode.values()].sort(
    (a, b) => confidenceOrder[b.confidence] - confidenceOrder[a.confidence],
  );

  return { opportunities: sorted };
}
