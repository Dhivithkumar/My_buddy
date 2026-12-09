import type { PlaybookRule } from '../../shared/schemas';
import { evaluateOpportunityConfidence } from './confidence';
import type {
  MissingInfoItem,
  OpportunityBusinessInput,
  OpportunityCandidateResult,
  OpportunityEvidenceInput,
  OpportunityFactInput,
  PlaybookFactCondition,
} from './types';
import { computeDeterministicFingerprint, safeParseFactValue } from './validation';

function evaluateFactCondition(
  cond: PlaybookFactCondition,
  factValue: unknown,
  currentYear: number,
): boolean {
  switch (cond.op) {
    case 'exists':
      return factValue !== undefined && factValue !== null;
    case 'equals':
      return factValue === cond.value;
    case 'not_equals':
      return factValue !== cond.value;
    case 'gte':
      return typeof factValue === 'number' && typeof cond.value === 'number' && factValue >= cond.value;
    case 'lte': {
      // Support relative copyright year expressions if encoded cleanly or numeric threshold
      if (cond.key === 'copyright_year' && typeof cond.value === 'number' && cond.value < 0) {
        return typeof factValue === 'number' && factValue <= currentYear + cond.value;
      }
      return typeof factValue === 'number' && typeof cond.value === 'number' && factValue <= cond.value;
    }
  }
}

function isAddressIncomplete(business: OpportunityBusinessInput): boolean {
  let hasStructuredField = false;
  try {
    const parsed = JSON.parse(business.addressJson) as Record<string, unknown>;
    hasStructuredField = ['street', 'locality', 'postcode', 'postalCode', 'freeform', 'line1'].some(
      (k) => typeof parsed[k] === 'string' && parsed[k].trim().length > 0,
    );
  } catch {
    hasStructuredField = false;
  }
  return !hasStructuredField && (!business.city || business.city.trim().length === 0);
}

function buildMissingInfo(
  rule: PlaybookRule,
  business: OpportunityBusinessInput,
  activeFactsByKey: ReadonlyMap<string, OpportunityFactInput[]>,
  contradictions: readonly string[],
): MissingInfoItem[] {
  const items: MissingInfoItem[] = [];
  const specs = rule.missingInfoSpecs ?? [];

  for (const spec of specs) {
    if (spec.checkType === 'website_unconfirmed') {
      if (
        !business.hasOfficialWebsiteVerified &&
        business.websiteClassification !== 'NO_WEBSITE_FOUND'
      ) {
        items.push({
          field: spec.field,
          label: spec.label,
          reason: `Website classification is ${business.websiteClassification ?? 'unchecked'}.`,
          category: 'website_unconfirmed',
        });
      }
      continue;
    }

    if (spec.checkType === 'contact_missing') {
      if (business.usableContactCount === 0) {
        items.push({
          field: spec.field,
          label: spec.label,
          reason: 'No usable email or phone contact is confirmed yet.',
          category: 'contact_missing',
        });
      }
      continue;
    }

    if (spec.checkType === 'address_incomplete') {
      if (isAddressIncomplete(business)) {
        items.push({
          field: spec.field,
          label: spec.label,
          reason: 'Business street/locality/PIN and city details are incomplete.',
          category: 'address_incomplete',
        });
      }
      continue;
    }

    // fact_missing
    const matchingFacts = activeFactsByKey.get(spec.field) ?? [];
    if (matchingFacts.length === 0) {
      items.push({
        field: spec.field,
        label: spec.label,
        reason: `Fact "${spec.field}" has not been observed yet.`,
        category: 'fact_missing',
      });
    }
  }

  for (const required of rule.requiredFacts ?? []) {
    const existing = activeFactsByKey.get(required.factKey) ?? [];
    if (
      existing.length === 0 &&
      !items.some((i) => i.field === required.factKey)
    ) {
      items.push({
        field: required.factKey,
        label: required.label,
        reason: `Required supporting fact "${required.factKey}" is missing.`,
        category: 'fact_missing',
      });
    }
  }

  for (const msg of contradictions) {
    items.push({
      field: 'conflicting_facts',
      label: 'Conflicting fact resolution needed',
      reason: msg,
      category: 'fact_missing',
    });
  }

  return items;
}

export interface MatchRuleParams {
  rule: PlaybookRule;
  playbookCategory: string;
  playbookVersion: number;
  business: OpportunityBusinessInput;
  activeFacts: readonly OpportunityFactInput[];
  evidenceById: ReadonlyMap<string, OpportunityEvidenceInput>;
  resolvedServiceId: string | null;
  resolvedServiceCode: string | null;
  currentYear?: number;
}

/**
 * Evaluates a single playbook rule against active facts and business state deterministically.
 */
export function matchPlaybookRule(params: MatchRuleParams): OpportunityCandidateResult | null {
  const {
    rule,
    playbookCategory,
    playbookVersion,
    business,
    activeFacts,
    evidenceById,
    resolvedServiceId,
    resolvedServiceCode,
  } = params;

  const currentYear = params.currentYear ?? new Date().getUTCFullYear();
  const activeFactsByKey = new Map<string, OpportunityFactInput[]>();
  for (const f of activeFacts) {
    if (f.status !== 'observed' && f.status !== 'verified') continue;
    const arr = activeFactsByKey.get(f.key) ?? [];
    arr.push(f);
    activeFactsByKey.set(f.key, arr);
  }

  const conditions = rule.matchingConditions;
  const supportingFacts: OpportunityFactInput[] = [];
  const contradictionDetails: string[] = [];
  let hasContradiction = false;
  let explicitlyDisproved = false;

  // 1) Evaluate website class conditions if defined
  const websiteClasses = conditions?.websiteClasses ?? [];
  if (websiteClasses.length > 0) {
    const websiteFacts = activeFactsByKey.get('website_classification') ?? [];
    const effectiveClass = business.websiteClassification;

    if (effectiveClass && websiteClasses.includes(effectiveClass)) {
      for (const wf of websiteFacts) {
        if (wf.hasConflict) {
          hasContradiction = true;
          contradictionDetails.push('website_classification has unresolved source conflict');
        }
        supportingFacts.push(wf);
      }
    } else if (
      effectiveClass === 'CONFIRMED_OFFICIAL_WEBSITE' &&
      websiteClasses.length === 1 &&
      websiteClasses[0] === 'NO_WEBSITE_FOUND'
    ) {
      // Confirmed website explicitly disproves a "no website" opportunity
      explicitlyDisproved = true;
    } else if (
      effectiveClass !== null &&
      effectiveClass !== 'INSUFFICIENT_EVIDENCE' &&
      !websiteClasses.includes(effectiveClass)
    ) {
      explicitlyDisproved = true;
    }
  }

  // 2) Evaluate structured fact conditions
  const factConditions = conditions?.factConditions ?? [];
  let anyFactConditionDisproved = false;
  for (const fc of factConditions) {
    const factsForKey = activeFactsByKey.get(fc.key) ?? [];
    if (factsForKey.length === 0) continue;

    let anyMatched = false;
    let anyOpposed = false;
    for (const fact of factsForKey) {
      const parsedVal = safeParseFactValue(fact.valueJson);
      if (fact.hasConflict) {
        hasContradiction = true;
        contradictionDetails.push(`Fact "${fc.key}" has conflicting sources`);
      }
      if (evaluateFactCondition(fc, parsedVal, currentYear)) {
        supportingFacts.push(fact);
        anyMatched = true;
      } else {
        anyOpposed = true;
      }
    }

    if (anyMatched && anyOpposed) {
      hasContradiction = true;
      contradictionDetails.push(`Multiple active values disagree on "${fc.key}"`);
    } else if (!anyMatched && anyOpposed) {
      anyFactConditionDisproved = true;
    }
  }

  // Also collect optional/required corroborating facts when rule's core condition isn't disproved
  if (!explicitlyDisproved && !anyFactConditionDisproved && supportingFacts.length > 0) {
    const seenIds = new Set(supportingFacts.map((f) => f.id));
    for (const spec of [...(rule.requiredFacts ?? []), ...(rule.optionalFacts ?? [])]) {
      const extraFacts = activeFactsByKey.get(spec.factKey) ?? [];
      for (const f of extraFacts) {
        if (!seenIds.has(f.id)) {
          // Only attach corroborating fact if its condition does not contradict rule
          if (
            spec.factKey === 'official_website_url' ||
            spec.factKey === 'has_https' ||
            spec.factKey === 'tls_valid' ||
            spec.factKey === 'has_viewport_meta' ||
            spec.factKey === 'copyright_year' ||
            spec.factKey === 'outdated_signals_count' ||
            spec.factKey === 'no_website_found_in_checked_sources' ||
            spec.factKey === 'has_booking_widget' ||
            spec.factKey === 'has_ecommerce' ||
            spec.factKey === 'has_whatsapp_widget' ||
            spec.factKey === 'needs_js_render'
          ) {
            if (f.hasConflict) {
              hasContradiction = true;
              contradictionDetails.push(`Corroborating fact "${f.key}" has conflict`);
            }
            supportingFacts.push(f);
            seenIds.add(f.id);
          }
        }
      }
    }
  }

  if (explicitlyDisproved || anyFactConditionDisproved) {
    return null;
  }

  const allowCategoryOnly =
    conditions?.allowCategoryOnlyInference ?? rule.inferredByDefault;

  const confidenceEval = evaluateOpportunityConfidence({
    supportingFacts,
    evidenceById,
    hasContradiction,
    contradictionDetails,
    allowCategoryOnlyInference: allowCategoryOnly,
  });

  if (!confidenceEval.qualified) {
    return null;
  }

  const missingInfo = buildMissingInfo(
    rule,
    business,
    activeFactsByKey,
    contradictionDetails,
  );

  const title = confidenceEval.inferred
    ? `Possible need: ${rule.opportunityTitle}`
    : rule.opportunityTitle;

  const fingerprint = computeDeterministicFingerprint({
    ruleCode: rule.code,
    playbookVersion,
    serviceId: resolvedServiceId,
    websiteClass: business.websiteClassification,
    factIds: confidenceEval.supportingFactIds.slice().sort(),
    confidence: confidenceEval.confidence,
    inferred: confidenceEval.inferred,
    missingFields: missingInfo.map((m) => m.field).sort(),
  });

  return {
    code: rule.code,
    title,
    problemText: rule.problemSummary,
    serviceId: resolvedServiceId,
    serviceCode: resolvedServiceCode,
    evidenceFactIds: confidenceEval.supportingFactIds,
    evidenceIds: confidenceEval.supportingEvidenceIds,
    inferred: confidenceEval.inferred,
    confidence: confidenceEval.confidence,
    confidenceReason: confidenceEval.reason,
    missingInfo,
    angle: rule.angle,
    playbookCategory,
    playbookVersion,
    inputFingerprint: fingerprint,
  };
}
