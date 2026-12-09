import type { PlaybookRule, ServiceRecord } from '../../shared/schemas';
import type { PlaybookMatchingConditions } from './types';

export type ServiceOpportunityTriggerCondition =
  | 'no_website'
  | 'website_outdated'
  | 'website_inaccessible'
  | 'missing_booking'
  | 'missing_ecommerce'
  | 'missing_whatsapp_or_lead_form'
  | 'poor_mobile_or_performance'
  | 'category_default';

export interface ServiceOpportunityRuleRecord {
  id: string;
  serviceCode: string;
  opportunityCode: string;
  title: string;
  problemSummary: string;
  angle: string;
  triggerCondition: ServiceOpportunityTriggerCondition;
  confidence: 'low' | 'med' | 'high';
  priority: number;
  active: boolean;
}

function toMatchingConditions(
  condition: ServiceOpportunityTriggerCondition,
): PlaybookMatchingConditions {
  switch (condition) {
    case 'no_website':
      return {
        websiteClasses: ['NO_WEBSITE_FOUND', 'WEBSITE_INACCESSIBLE'],
        factConditions: [
          { key: 'no_website_found_in_checked_sources', op: 'equals', value: true },
        ],
        allowCategoryOnlyInference: false,
      };
    case 'website_outdated':
      return {
        websiteClasses: ['WEBSITE_POSSIBLY_OUTDATED'],
        allowCategoryOnlyInference: false,
      };
    case 'website_inaccessible':
      return {
        websiteClasses: ['WEBSITE_INACCESSIBLE'],
        allowCategoryOnlyInference: false,
      };
    case 'missing_booking':
      return {
        websiteClasses: ['CONFIRMED_OFFICIAL_WEBSITE', 'WEBSITE_POSSIBLY_OUTDATED'],
        factConditions: [{ key: 'has_booking_widget', op: 'equals', value: false }],
        allowCategoryOnlyInference: false,
      };
    case 'missing_ecommerce':
      return {
        websiteClasses: ['CONFIRMED_OFFICIAL_WEBSITE', 'WEBSITE_POSSIBLY_OUTDATED'],
        factConditions: [{ key: 'has_ecommerce', op: 'equals', value: false }],
        allowCategoryOnlyInference: false,
      };
    case 'missing_whatsapp_or_lead_form':
      return {
        websiteClasses: ['CONFIRMED_OFFICIAL_WEBSITE', 'WEBSITE_POSSIBLY_OUTDATED'],
        factConditions: [{ key: 'has_whatsapp_widget', op: 'equals', value: false }],
        allowCategoryOnlyInference: false,
      };
    case 'poor_mobile_or_performance':
      return {
        websiteClasses: ['CONFIRMED_OFFICIAL_WEBSITE', 'WEBSITE_POSSIBLY_OUTDATED'],
        factConditions: [{ key: 'needs_js_render', op: 'equals', value: true }],
        allowCategoryOnlyInference: false,
      };
    case 'category_default':
      return {
        websiteClasses: ['NO_WEBSITE_FOUND', 'INSUFFICIENT_EVIDENCE'],
        allowCategoryOnlyInference: true,
      };
  }
}

/**
 * Resolves the closest matching active service for an unbound (`serviceCode: null`) playbook rule
 * when a campaign offers multiple active services.
 */
export function resolveUnboundRuleService(
  rule: Pick<PlaybookRule, 'code' | 'signalCode' | 'angle' | 'serviceCode'>,
  activeServiceByCode: ReadonlyMap<string, ServiceRecord>,
  campaignServiceCodes?: readonly string[],
): ServiceRecord | null {
  const candidatePool =
    campaignServiceCodes && campaignServiceCodes.length > 0
      ? campaignServiceCodes
          .map((code) => activeServiceByCode.get(code))
          .filter((s): s is ServiceRecord => Boolean(s))
      : Array.from(activeServiceByCode.values());

  if (candidatePool.length === 0) {
    return null;
  }
  if (candidatePool.length === 1) {
    return candidatePool[0]!;
  }

  const hay = `${rule.code} ${rule.signalCode} ${rule.angle}`.toLowerCase();
  const findPreferred = (codes: readonly string[]): ServiceRecord | null => {
    for (const code of codes) {
      const match = candidatePool.find((s) => s.code === code);
      if (match) return match;
    }
    return null;
  };

  if (hay.includes('no_website') || hay.includes('owned_web_presence')) {
    return findPreferred(['business_website', 'lead_gen_enquiries', 'website_redesign']) ?? candidatePool[0]!;
  }
  if (hay.includes('outdated') || hay.includes('modern') || hay.includes('redesign') || hay.includes('mobile')) {
    return findPreferred(['website_redesign', 'business_website']) ?? candidatePool[0]!;
  }
  if (hay.includes('booking') || hay.includes('appointment')) {
    return findPreferred(['booking_system', 'lead_gen_enquiries', 'web_application']) ?? candidatePool[0]!;
  }
  if (hay.includes('ecommerce') || hay.includes('shop') || hay.includes('cart')) {
    return findPreferred(['ecommerce_setup', 'web_application']) ?? candidatePool[0]!;
  }
  if (hay.includes('enquiry') || hay.includes('lead') || hay.includes('whatsapp')) {
    return findPreferred(['lead_gen_enquiries', 'automation_ai', 'business_website']) ?? candidatePool[0]!;
  }

  return candidatePool[0]!;
}

/**
 * Converts SQLite-stored universal `service_opportunity_rule` rows into standard `PlaybookRule`s
 * filtered strictly to active services selected by the user/campaign.
 */
export function convertServiceOpportunityRulesToPlaybookRules(
  rules: readonly ServiceOpportunityRuleRecord[],
  activeServiceByCode: ReadonlyMap<string, ServiceRecord>,
  campaignServiceCodes?: readonly string[],
): PlaybookRule[] {
  const allowedServices =
    campaignServiceCodes && campaignServiceCodes.length > 0
      ? new Set(campaignServiceCodes)
      : null;

  return rules
    .filter((r) => {
      if (!r.active) return false;
      const svc = activeServiceByCode.get(r.serviceCode);
      if (!svc) return false;
      if (allowedServices && !allowedServices.has(r.serviceCode)) return false;
      return true;
    })
    .sort((a, b) => b.priority - a.priority)
    .map((r) => ({
      code: r.opportunityCode,
      signalCode: r.triggerCondition,
      opportunityTitle: r.title,
      problemSummary: r.problemSummary,
      inferredByDefault: r.triggerCondition === 'category_default',
      confidenceHint: r.confidence === 'med' ? 'medium' : r.confidence,
      serviceCode: r.serviceCode,
      angle: r.angle,
      matchingConditions: toMatchingConditions(r.triggerCondition),
      requiredFacts: [],
      optionalFacts: [
        { factKey: 'official_website_url', label: 'Official website URL', independentGroup: 'http_check' },
        { factKey: 'has_whatsapp_widget', label: 'WhatsApp link detection', independentGroup: 'html_signal' },
        { factKey: 'needs_js_render', label: 'JS render requirement check', independentGroup: 'html_signal' },
      ],
      missingInfoSpecs: [],
    }));
}
