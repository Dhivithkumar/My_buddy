import type { PlaybookRules } from '../../shared/schemas';

/**
 * Generates a schema-compliant starter playbook for any custom user niche
 * (such as "furniture-stores" or "medical-clinics") so discovery, opportunity matching,
 * scoring, and outreach work identically across both built-in and custom categories.
 */
export function buildDefaultPlaybookForCustomCategory(input: {
  categoryCode: string;
  categoryName: string;
}): PlaybookRules {
  const label = input.categoryName.trim() || input.categoryCode;
  const slug =
    input.categoryCode
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 42) || 'custom';

  return {
    categoryCode: input.categoryCode,
    version: 1,
    description: `Configurable web presence and customer enquiry playbook for ${label}.`,
    signals: [
      {
        code: 'no_website_found',
        label: 'No official website found in checked sources',
        description: 'Checked sources did not confirm an owned business website.',
        kind: 'website_presence',
      },
      {
        code: 'missing_enquiry_flow',
        label: 'Limited direct customer enquiry or booking path',
        description: 'Checked site lacks a detected booking, appointment, or enquiry capture flow.',
        kind: 'conversion_gap',
      },
      {
        code: 'outdated_mobile_layout',
        label: 'Outdated mobile or security signals',
        description: 'Site lacks HTTPS, mobile viewport tag, or carries stale technical cues.',
        kind: 'technical_hygiene',
      },
    ],
    rules: [
      {
        code: `${slug}_no_website`,
        signalCode: 'no_website_found',
        opportunityTitle: `Build an official business website for ${label}`,
        problemSummary: `Customers searching online for ${label.toLowerCase()} cannot easily verify services, timings, or direct contact on an owned site.`,
        inferredByDefault: true,
        confidenceHint: 'medium',
        serviceCode: null,
        angle: 'owned_web_presence',
        matchingConditions: {
          websiteClasses: ['NO_WEBSITE_FOUND', 'WEBSITE_INACCESSIBLE'],
          factConditions: [
            { key: 'no_website_found_in_checked_sources', op: 'equals', value: true },
          ],
          allowCategoryOnlyInference: true,
        },
        requiredFacts: [
          {
            factKey: 'website_classification',
            label: 'Website check completed',
            independentGroup: 'web_check',
          },
        ],
        optionalFacts: [],
        missingInfoSpecs: [
          {
            field: 'website_classification',
            label: 'Website presence not confirmed yet',
            checkType: 'website_unconfirmed',
          },
          {
            field: 'contact',
            label: 'Direct phone or email missing',
            checkType: 'contact_missing',
          },
        ],
      },
      {
        code: `${slug}_enquiry_flow`,
        signalCode: 'missing_enquiry_flow',
        opportunityTitle: `Add direct enquiry & lead capture flow`,
        problemSummary: `Visitors checking ${label.toLowerCase()} websites convert better when they see clear services and an instant enquiry or WhatsApp action.`,
        inferredByDefault: false,
        confidenceHint: 'medium',
        serviceCode: null,
        angle: 'direct_enquiry_capture',
        matchingConditions: {
          websiteClasses: ['CONFIRMED_OFFICIAL_WEBSITE', 'WEBSITE_POSSIBLY_OUTDATED'],
          factConditions: [{ key: 'has_booking_widget', op: 'equals', value: false }],
          allowCategoryOnlyInference: false,
        },
        requiredFacts: [
          {
            factKey: 'official_website_url',
            label: 'Confirmed official website URL',
            independentGroup: 'http_check',
          },
          {
            factKey: 'has_booking_widget',
            label: 'Enquiry/booking widget inspection',
            independentGroup: 'html_signal',
          },
        ],
        optionalFacts: [],
        missingInfoSpecs: [
          {
            field: 'has_booking_widget',
            label: 'Enquiry flow not inspected yet',
            checkType: 'fact_missing',
          },
        ],
      },
      {
        code: `${slug}_modern_refresh`,
        signalCode: 'outdated_mobile_layout',
        opportunityTitle: 'Modernize mobile layout and HTTPS security',
        problemSummary:
          'Missing HTTPS or non-mobile-friendly layouts create trust warnings on modern smartphones.',
        inferredByDefault: false,
        confidenceHint: 'low',
        serviceCode: null,
        angle: 'mobile_reliability',
        matchingConditions: {
          websiteClasses: ['CONFIRMED_OFFICIAL_WEBSITE', 'WEBSITE_POSSIBLY_OUTDATED'],
          factConditions: [{ key: 'outdated_signals_count', op: 'gte', value: 1 }],
          allowCategoryOnlyInference: false,
        },
        requiredFacts: [
          {
            factKey: 'outdated_signals_count',
            label: 'Technical hygiene signals checked',
            independentGroup: 'technical',
          },
        ],
        optionalFacts: [
          { factKey: 'has_https', label: 'HTTPS transport check', independentGroup: 'http_check' },
          {
            factKey: 'has_viewport_meta',
            label: 'Mobile viewport tag check',
            independentGroup: 'html_signal',
          },
        ],
        missingInfoSpecs: [
          {
            field: 'outdated_signals_count',
            label: 'Site technical checks pending',
            checkType: 'fact_missing',
          },
        ],
      },
    ],
    associatedServiceCodes: [],
    outreachAngles: [
      {
        code: 'owned_web_presence',
        title: 'Official Website & Visibility',
        description: 'Focus on helping local customers verify hours, products, and direct contact.',
        openerGuidance: 'Mention only checked public sources without claiming absence as proven.',
      },
      {
        code: 'direct_enquiry_capture',
        title: 'Direct Customer Enquiries',
        description: 'Focus on turning website visitors into phone/WhatsApp/form enquiries.',
        openerGuidance: 'Reference observed website structure accurately.',
      },
      {
        code: 'mobile_reliability',
        title: 'Mobile Experience & HTTPS',
        description: 'Highlight concrete mobile viewport or HTTPS findings.',
        openerGuidance: 'Cite specific stored HTTPS/viewport facts.',
      },
    ],
  };
}
