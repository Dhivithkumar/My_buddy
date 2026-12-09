import { load as loadHtml } from 'cheerio';
import type {
  DetectorCategoryResultDto,
  DetectorSignalHitDto,
  WebsiteDetectorsBundleDto,
} from '../../shared/types';

export interface RunDetectorsInput {
  html: string;
  sourceUrl: string;
  observedAt: string;
  headers?: Record<string, string | string[] | undefined>;
  visibleTextLength?: number;
  needsJsRender?: boolean;
}

interface SignalRule {
  label: string;
  signal: string;
  strength: 'strong' | 'moderate' | 'weak';
  match: (ctx: {
    headersLower: Record<string, string>;
    generatorLower: string;
    scriptSrcs: string[];
    linkHrefs: string[];
    stylesheetHrefs: string[];
    iframeSrcs: string[];
    formActions: string[];
    metaKeys: string[];
  }) => boolean;
}

const CMS_RULES: SignalRule[] = [
  {
    label: 'WordPress',
    signal: 'meta_generator_wordpress',
    strength: 'strong',
    match: ({ generatorLower }) => generatorLower.includes('wordpress'),
  },
  {
    label: 'WordPress',
    signal: 'wp_content_or_includes_asset',
    strength: 'strong',
    match: ({ scriptSrcs, stylesheetHrefs }) =>
      [...scriptSrcs, ...stylesheetHrefs].some(
        (u) => u.includes('/wp-content/') || u.includes('/wp-includes/'),
      ),
  },
  {
    label: 'WordPress',
    signal: 'wp_json_link',
    strength: 'moderate',
    match: ({ linkHrefs }) => linkHrefs.some((u) => u.includes('/wp-json')),
  },
  {
    label: 'Shopify',
    signal: 'header_x_shopify_stage',
    strength: 'strong',
    match: ({ headersLower }) => Boolean(headersLower['x-shopify-stage']),
  },
  {
    label: 'Shopify',
    signal: 'cdn_shopify_asset',
    strength: 'strong',
    match: ({ scriptSrcs, stylesheetHrefs }) =>
      [...scriptSrcs, ...stylesheetHrefs].some((u) => u.includes('cdn.shopify.com')),
  },
  {
    label: 'Wix',
    signal: 'wixstatic_asset',
    strength: 'strong',
    match: ({ scriptSrcs, stylesheetHrefs }) =>
      [...scriptSrcs, ...stylesheetHrefs].some((u) => u.includes('wixstatic.com')),
  },
  {
    label: 'Wix',
    signal: 'meta_generator_wix',
    strength: 'strong',
    match: ({ generatorLower }) => generatorLower.includes('wix.com'),
  },
  {
    label: 'Squarespace',
    signal: 'static1_squarespace_asset',
    strength: 'strong',
    match: ({ scriptSrcs, stylesheetHrefs }) =>
      [...scriptSrcs, ...stylesheetHrefs].some((u) => u.includes('static1.squarespace.com')),
  },
  {
    label: 'Squarespace',
    signal: 'meta_generator_squarespace',
    strength: 'strong',
    match: ({ generatorLower }) => generatorLower.includes('squarespace'),
  },
  {
    label: 'Webflow',
    signal: 'website_files_asset',
    strength: 'strong',
    match: ({ scriptSrcs, stylesheetHrefs }) =>
      [...scriptSrcs, ...stylesheetHrefs].some((u) => u.includes('website-files.com')),
  },
  {
    label: 'Webflow',
    signal: 'meta_generator_webflow',
    strength: 'strong',
    match: ({ generatorLower }) => generatorLower.includes('webflow'),
  },
  {
    label: 'Odoo',
    signal: 'meta_generator_odoo',
    strength: 'strong',
    match: ({ generatorLower }) => generatorLower.includes('odoo'),
  },
  {
    label: 'Zoho Sites',
    signal: 'meta_generator_zoho_sites',
    strength: 'strong',
    match: ({ generatorLower }) => generatorLower.includes('zoho'),
  },
  {
    label: 'Duda',
    signal: 'duda_cdn_asset',
    strength: 'strong',
    match: ({ scriptSrcs, stylesheetHrefs }) =>
      [...scriptSrcs, ...stylesheetHrefs].some((u) => u.includes('irp.cdn-website.com')),
  },
];

const BOOKING_RULES: SignalRule[] = [
  {
    label: 'External Booking Widget',
    signal: 'booking_widget_provider_url',
    strength: 'strong',
    match: ({ scriptSrcs, linkHrefs, iframeSrcs }) =>
      [...scriptSrcs, ...linkHrefs, ...iframeSrcs].some((u) =>
        /calendly\.com|cal\.com|practo\.com|fresha\.com|setmore\.com|acuityscheduling\.com|simplybook\.me|opentable\.com|booksy\.com|mindbodyonline\.com/i.test(
          u,
        ),
      ),
  },
  {
    label: 'On-Site Booking Endpoint',
    signal: 'booking_path_action',
    strength: 'moderate',
    match: ({ linkHrefs, formActions }) =>
      [...linkHrefs, ...formActions].some((u) =>
        /\/(?:book|booking|book-appointment|appointments|schedule-visit|reserve)\b/i.test(u),
      ),
  },
];

const ECOMMERCE_RULES: SignalRule[] = [
  {
    label: 'Shopify Storefront',
    signal: 'shopify_storefront_signal',
    strength: 'strong',
    match: ({ headersLower, scriptSrcs, linkHrefs }) =>
      Boolean(headersLower['x-shopify-stage']) ||
      scriptSrcs.some((u) => u.includes('cdn.shopify.com')) ||
      linkHrefs.some((u) => u.includes('/cart') && scriptSrcs.some((s) => s.includes('shopify'))),
  },
  {
    label: 'WooCommerce',
    signal: 'woocommerce_plugin_asset',
    strength: 'strong',
    match: ({ scriptSrcs, stylesheetHrefs, metaKeys }) =>
      [...scriptSrcs, ...stylesheetHrefs].some((u) => u.includes('/woocommerce/')) ||
      metaKeys.some((m) => m.includes('woocommerce')),
  },
  {
    label: 'Storefront Cart/Shop Path',
    signal: 'cart_or_checkout_path',
    strength: 'moderate',
    match: ({ linkHrefs, formActions }) =>
      [...linkHrefs, ...formActions].some((u) => /\/(?:cart|checkout|add-to-cart|product)\b/i.test(u)),
  },
];

const PAYMENT_RULES: SignalRule[] = [
  {
    label: 'Online Payment Gateway',
    signal: 'payment_gateway_script_or_link',
    strength: 'strong',
    match: ({ scriptSrcs, linkHrefs, formActions }) =>
      [...scriptSrcs, ...linkHrefs, ...formActions].some((u) =>
        /checkout\.razorpay\.com|api\.razorpay\.com|cashfree\.com|js\.stripe\.com|checkout\.stripe\.com|paypal\.com\/sdk|paytm\.in|phonepe\.com/i.test(
          u,
        ),
      ),
  },
];

function evaluateRuleSet(
  detectorName: string,
  rules: readonly SignalRule[],
  ctx: Parameters<SignalRule['match']>[0],
  sourceUrl: string,
  observedAt: string,
  insufficientPage: boolean,
): DetectorCategoryResultDto {
  const hits: Array<{ label: string; hit: DetectorSignalHitDto }> = [];

  for (const rule of rules) {
    if (rule.match(ctx)) {
      hits.push({
        label: rule.label,
        hit: {
          signal: rule.signal,
          sourceUrl,
          observedAt,
          detectorName,
          strength: rule.strength,
        },
      });
    }
  }

  if (hits.length === 0) {
    return {
      status: insufficientPage ? 'unknown' : 'not_detected',
      detectedLabel: null,
      confidence: insufficientPage ? 'unknown' : 'medium',
      signals: [],
    };
  }

  // Group hits by detected label and require either >=2 signals OR 1 strong structural signal
  const byLabel = new Map<string, DetectorSignalHitDto[]>();
  for (const entry of hits) {
    const arr = byLabel.get(entry.label) ?? [];
    arr.push(entry.hit);
    byLabel.set(entry.label, arr);
  }

  let bestLabel: string | null = null;
  let bestSignals: DetectorSignalHitDto[] = [];
  for (const [label, labelSignals] of byLabel.entries()) {
    if (labelSignals.length > bestSignals.length) {
      bestLabel = label;
      bestSignals = labelSignals;
    }
  }

  const strongCount = bestSignals.filter((s) => s.strength === 'strong').length;
  const weakOnly = bestSignals.every((s) => s.strength === 'weak');

  // Guard: never assert confirmed platform from a single weak signal alone
  if (weakOnly && bestSignals.length < 2) {
    return {
      status: 'unknown',
      detectedLabel: null,
      confidence: 'low',
      signals: bestSignals,
    };
  }

  const status: DetectorCategoryResultDto['status'] =
    bestSignals.length >= 2 || strongCount >= 1 ? 'confirmed' : 'probable';
  const confidence: DetectorCategoryResultDto['confidence'] =
    bestSignals.length >= 2 || strongCount >= 1 ? 'high' : 'medium';

  return {
    status,
    detectedLabel: bestLabel,
    confidence,
    signals: bestSignals,
  };
}

/**
 * Deterministic multi-signal CMS, booking, e-commerce, and payment detector.
 * Inspects HTML structural attributes, script/stylesheet sources, form actions,
 * and HTTP response headers — ignoring prose text to avoid false positives.
 */
export function runWebsiteDetectors(input: RunDetectorsInput): WebsiteDetectorsBundleDto {
  const $ = loadHtml(input.html);
  const headersLower: Record<string, string> = {};
  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      if (v === undefined) continue;
      headersLower[k.toLowerCase()] = Array.isArray(v) ? v.join(', ').toLowerCase() : String(v).toLowerCase();
    }
  }

  const generatorLower = ($('meta[name="generator"]').attr('content') ?? '').trim().toLowerCase();
  const scriptSrcs = $('script[src]')
    .map((_i, el) => ($(el).attr('src') ?? '').trim().toLowerCase())
    .get()
    .filter(Boolean);
  const stylesheetHrefs = $('link[href]')
    .map((_i, el) => ($(el).attr('href') ?? '').trim().toLowerCase())
    .get()
    .filter(Boolean);
  const linkHrefs = $('a[href]')
    .map((_i, el) => ($(el).attr('href') ?? '').trim().toLowerCase())
    .get()
    .filter(Boolean);
  const iframeSrcs = $('iframe[src]')
    .map((_i, el) => ($(el).attr('src') ?? '').trim().toLowerCase())
    .get()
    .filter(Boolean);
  const formActions = $('form[action]')
    .map((_i, el) => ($(el).attr('action') ?? '').trim().toLowerCase())
    .get()
    .filter(Boolean);
  const metaKeys = $('meta[name], meta[property]')
    .map((_i, el) => (($(el).attr('name') ?? $(el).attr('property') ?? '')).trim().toLowerCase())
    .get()
    .filter(Boolean);

  const insufficientPage = Boolean(input.needsJsRender) || (input.visibleTextLength ?? 200) < 100;
  const ctx = {
    headersLower,
    generatorLower,
    scriptSrcs,
    linkHrefs: [...linkHrefs, ...stylesheetHrefs],
    stylesheetHrefs,
    iframeSrcs,
    formActions,
    metaKeys,
  };

  return {
    sourceUrl: input.sourceUrl,
    observedAt: input.observedAt,
    cms: evaluateRuleSet('cms_detector', CMS_RULES, ctx, input.sourceUrl, input.observedAt, insufficientPage),
    booking: evaluateRuleSet('booking_detector', BOOKING_RULES, ctx, input.sourceUrl, input.observedAt, insufficientPage),
    ecommerce: evaluateRuleSet('ecommerce_detector', ECOMMERCE_RULES, ctx, input.sourceUrl, input.observedAt, insufficientPage),
    payment: evaluateRuleSet('payment_detector', PAYMENT_RULES, ctx, input.sourceUrl, input.observedAt, insufficientPage),
  };
}
