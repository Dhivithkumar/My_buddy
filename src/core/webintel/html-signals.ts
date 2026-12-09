import { load as loadHtml } from 'cheerio';
import { extractPeopleAndRolesFromHtml } from './person-role-extractor';
import type { HtmlSignals, PersonRoleSignal } from './types';
import { buildSameSiteUrl, isHighValueSubpagePath } from './url';

const KNOWN_SOCIAL_DOMAINS = [
  'facebook.com',
  'fb.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'twitter.com',
  'x.com',
  'pinterest.com',
  'threads.net',
];

const PARKED_SIGNATURES: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /\bthis domain (?:is|may be) for sale\b/i, label: 'domain_for_sale' },
  { pattern: /\bbuy this domain\b/i, label: 'buy_this_domain' },
  { pattern: /\bdomain (?:is )?parked\b/i, label: 'domain_parked' },
  { pattern: /\bparked free,?\s*courtesy of\b/i, label: 'godaddy_parked' },
  { pattern: /\bsedo domain parking\b|\bsedo\.com\b/i, label: 'sedo_parking' },
  { pattern: /\bafternic\b|\bdan\.com\b/i, label: 'marketplace_parking' },
  { pattern: /\bthis website is currently unavailable\b|\baccount suspended\b/i, label: 'suspended_placeholder' },
  { pattern: /\bwebsite coming soon\b/i, label: 'coming_soon_placeholder' },
];

const EMAIL_TEXT_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_TEXT_RE = /(?:\+?\d[\d\s\-()]{7,18}\d)/g;

function cleanText(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

function uniqueNonEmpty(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function detectCms(htmlLower: string, generator: string | null): string | null {
  const gen = generator?.toLowerCase() ?? '';
  if (gen.includes('wordpress') || htmlLower.includes('/wp-content/') || htmlLower.includes('/wp-includes/')) {
    return 'WordPress';
  }
  if (gen.includes('shopify') || htmlLower.includes('cdn.shopify.com')) {
    return 'Shopify';
  }
  if (gen.includes('wix') || htmlLower.includes('wixstatic.com')) {
    return 'Wix';
  }
  if (gen.includes('squarespace') || htmlLower.includes('static1.squarespace.com')) {
    return 'Squarespace';
  }
  if (gen.includes('webflow') || htmlLower.includes('website-files.com')) {
    return 'Webflow';
  }
  if (gen.includes('zoho') || htmlLower.includes('zohosites')) {
    return 'Zoho Sites';
  }
  if (gen.includes('odoo') || htmlLower.includes('/web/assets/') && htmlLower.includes('odoo')) {
    return 'Odoo';
  }
  if (gen.includes('duda') || htmlLower.includes('irp.cdn-website.com')) {
    return 'Duda';
  }
  if (gen.includes('joomla') || htmlLower.includes('/media/jui/')) {
    return 'Joomla';
  }
  if (gen.includes('drupal')) {
    return 'Drupal';
  }
  return null;
}

function extractJqueryVersion($: ReturnType<typeof loadHtml>): string | null {
  let detected: string | null = null;
  $('script[src]').each((_idx, el) => {
    const src = $(el).attr('src') ?? '';
    const match = src.match(/jquery(?:[.-](\d+\.\d+(?:\.\d+)?))(?:\.min)?\.js/i);
    if (match?.[1]) {
      detected = match[1];
      return false;
    }
    return undefined;
  });
  return detected;
}

export function isLegacyJqueryVersion(version: string | null): boolean {
  if (!version) return false;
  const parts = version.split('.').map((p) => Number.parseInt(p, 10));
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor)) {
    return false;
  }
  return major < 1 || (major === 1 && minor < 9);
}

function extractCopyrightYear(text: string): { year: number | null; snippet: string | null } {
  const matches = [
    ...text.matchAll(/(?:©|&copy;|copyright(?:\s*\(c\))?)\s*(?:19|20)\d{2}(?:\s*[-–—]\s*((?:19|20)\d{2}))?/gi),
  ];
  let bestYear: number | null = null;
  let bestSnippet: string | null = null;
  const currentMaxValid = new Date().getUTCFullYear() + 1;

  for (const match of matches) {
    const snippet = cleanText(match[0]);
    const yearsInMatch = [...snippet.matchAll(/(19\d{2}|20\d{2})/g)].map((m) =>
      Number.parseInt(m[1]!, 10),
    );
    for (const yr of yearsInMatch) {
      if (yr >= 1995 && yr <= currentMaxValid && (bestYear === null || yr > bestYear)) {
        bestYear = yr;
        bestSnippet = snippet.slice(0, 120);
      }
    }
  }
  return { year: bestYear, snippet: bestSnippet };
}

/**
 * Extracts untrusted HTML signals safely using cheerio without executing scripts.
 * Prompt-injection text inside pages is treated strictly as inert plain text.
 */
export function extractHtmlSignals(
  html: string,
  pageUrl: string,
  lastModifiedHeader: string | null = null,
): HtmlSignals {
  const $ = loadHtml(html);

  const title = cleanText($('title').first().text()) || null;
  const metaDescription = cleanText($('meta[name="description"]').attr('content') ?? '') || null;
  const ogSiteName = cleanText($('meta[property="og:site_name"]').attr('content') ?? '') || null;
  const headerTitle = cleanText($('h1').first().text() || $('header').first().text().slice(0, 120)) || null;
  const generator = cleanText($('meta[name="generator"]').attr('content') ?? '') || null;
  const viewportMeta = $('meta[name="viewport"]').length > 0;
  const scriptCount = $('script').length;

  const hasMarquee = $('marquee').length > 0;
  const hasFlashEmbed =
    $('object[type*="flash"], embed[src*=".swf"], object[data*=".swf"]').length > 0 ||
    html.toLowerCase().includes('application/x-shockwave-flash');
  const legacyJqueryVersion = extractJqueryVersion($);

  const topLevelTables = $('body table').length;
  const hasSemanticLayout =
    $('main, nav, section, article').length > 0 ||
    html.includes('display:flex') ||
    html.includes('display: flex') ||
    html.includes('display:grid') ||
    html.includes('display: grid');
  const hasLegacyTableLayout = topLevelTables >= 3 && !hasSemanticLayout && !viewportMeta;

  const mailtoEmails: string[] = [];
  const telPhones: string[] = [];
  const whatsappLinks: string[] = [];
  const socialLinks: string[] = [];
  const contactLinks: string[] = [];
  const bookingWidgets: string[] = [];
  const ecommerce: string[] = [];

  $('a[href]').each((_idx, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (!rawHref) return;
    const lower = rawHref.toLowerCase();

    if (lower.startsWith('mailto:')) {
      const addrPart = rawHref.slice(7).split('?')[0] ?? '';
      for (const part of addrPart.split(/[,;]+/)) {
        const addr = part.trim();
        if (addr) mailtoEmails.push(addr);
      }
      return;
    }

    if (lower.startsWith('tel:')) {
      const tel = rawHref.slice(4).split('?')[0]?.trim() ?? '';
      if (tel) telPhones.push(tel);
      return;
    }

    if (lower.includes('wa.me/') || lower.includes('api.whatsapp.com/')) {
      whatsappLinks.push(rawHref);
      return;
    }

    if (KNOWN_SOCIAL_DOMAINS.some((domain) => lower.includes(domain))) {
      socialLinks.push(rawHref);
    }

    if (/calendly\.com|cal\.com|practo\.com|fresha\.com|setmore\.com|opentable\.com|zomato\.com\/.*book/i.test(lower)) {
      bookingWidgets.push(rawHref);
    }

    if (/razorpay\.com|cashfree\.com|stripe\.com|\/cart\b|\/checkout\b|\/shop\b/i.test(lower)) {
      ecommerce.push(rawHref);
    }

    const sameSite = buildSameSiteUrl(pageUrl, rawHref);
    if (sameSite && isHighValueSubpagePath(sameSite.pathname)) {
      contactLinks.push(sameSite.url);
    }
  });

  // Strip executable/style elements before computing visible text, separating adjacent closing tags cleanly
  const spacedForText = html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/([a-zA-Z0-9]+)>/g, '</$1> ');
  const textDoc = loadHtml(spacedForText);
  textDoc('script, style, noscript, svg, template').remove();
  const visibleText = cleanText(textDoc('body').text() || textDoc.root().text());
  const visibleTextLength = visibleText.length;
  const visibleTextSample = visibleText.slice(0, 3000);
  const needsJsRender = visibleTextLength < 200 && scriptCount >= 3;

  const copyrightTarget = cleanText(textDoc('footer').text()) || visibleText;
  const { year: copyrightYear, snippet: copyrightSnippet } = extractCopyrightYear(
    `${copyrightTarget} ${visibleText.slice(-1500)}`,
  );

  const htmlLower = html.toLowerCase();
  const cms = detectCms(htmlLower, generator);
  if (cms === 'Shopify' || htmlLower.includes('woocommerce')) {
    ecommerce.push(cms === 'Shopify' ? 'shopify_storefront' : 'woocommerce');
  }

  const parkedTarget = `${title ?? ''} ${visibleTextSample}`;
  const parkedMarkers: string[] = [];
  for (const sig of PARKED_SIGNATURES) {
    if (sig.pattern.test(parkedTarget)) {
      parkedMarkers.push(sig.label);
    }
  }

  const textEmails: string[] = [];
  if (visibleText.includes('@')) {
    for (const token of visibleText.slice(0, 250_000).split(/[\s,;<>()[\]"']+/)) {
      if (token.length <= 254 && token.includes('@')) {
        const m = token.match(EMAIL_TEXT_RE);
        if (m) textEmails.push(...m);
      }
    }
  }
  const textPhones = visibleText.length > 0
    ? uniqueNonEmpty(visibleText.slice(0, 250_000).match(PHONE_TEXT_RE) ?? [])
    : [];
  const personRoles = extractPeopleAndRolesFromHtml(html, pageUrl);

  return {
    title,
    metaDescription,
    ogSiteName,
    headerTitle,
    generator,
    viewportMeta,
    copyrightYear,
    copyrightSnippet,
    cms,
    bookingWidgets: uniqueNonEmpty(bookingWidgets),
    ecommerce: uniqueNonEmpty(ecommerce),
    contactLinks: uniqueNonEmpty(contactLinks),
    mailtoEmails: uniqueNonEmpty(mailtoEmails),
    telPhones: uniqueNonEmpty(telPhones),
    whatsappLinks: uniqueNonEmpty(whatsappLinks),
    socialLinks: uniqueNonEmpty(socialLinks),
    textEmails: uniqueNonEmpty(textEmails),
    textPhones,
    personRoles,
    pageUrl,
    visibleTextSample,
    visibleTextLength,
    scriptCount,
    needsJsRender,
    legacyJqueryVersion,
    hasMarquee,
    hasFlashEmbed,
    hasLegacyTableLayout,
    parkedMarkers: uniqueNonEmpty(parkedMarkers),
    lastModifiedHeader,
  };
}

/**
 * Merges homepage HTML signals with up to 2 fetched same-site contact/about subpages,
 * preserving homepage structural metadata while accumulating extracted contacts/text.
 */
export function mergeHtmlSignals(primary: HtmlSignals, subpages: readonly HtmlSignals[]): HtmlSignals {
  if (subpages.length === 0) {
    return primary;
  }

  let copyrightYear = primary.copyrightYear;
  let copyrightSnippet = primary.copyrightSnippet;
  for (const sub of subpages) {
    if (sub.copyrightYear && (!copyrightYear || sub.copyrightYear > copyrightYear)) {
      copyrightYear = sub.copyrightYear;
      copyrightSnippet = sub.copyrightSnippet;
    }
  }

  const combinedText = [primary.visibleTextSample, ...subpages.map((s) => s.visibleTextSample)]
    .filter(Boolean)
    .join(' \n ')
    .slice(0, 6000);

  return {
    ...primary,
    copyrightYear,
    copyrightSnippet,
    bookingWidgets: uniqueNonEmpty([
      ...primary.bookingWidgets,
      ...subpages.flatMap((s) => s.bookingWidgets),
    ]),
    ecommerce: uniqueNonEmpty([
      ...primary.ecommerce,
      ...subpages.flatMap((s) => s.ecommerce),
    ]),
    contactLinks: uniqueNonEmpty([
      ...primary.contactLinks,
      ...subpages.flatMap((s) => s.contactLinks),
    ]),
    mailtoEmails: uniqueNonEmpty([
      ...primary.mailtoEmails,
      ...subpages.flatMap((s) => s.mailtoEmails),
    ]),
    telPhones: uniqueNonEmpty([
      ...primary.telPhones,
      ...subpages.flatMap((s) => s.telPhones),
    ]),
    whatsappLinks: uniqueNonEmpty([
      ...primary.whatsappLinks,
      ...subpages.flatMap((s) => s.whatsappLinks),
    ]),
    socialLinks: uniqueNonEmpty([
      ...primary.socialLinks,
      ...subpages.flatMap((s) => s.socialLinks),
    ]),
    textEmails: uniqueNonEmpty([
      ...primary.textEmails,
      ...subpages.flatMap((s) => s.textEmails),
    ]),
    textPhones: uniqueNonEmpty([
      ...primary.textPhones,
      ...subpages.flatMap((s) => s.textPhones),
    ]),
    personRoles: (() => {
      const mergedMap = new Map<string, PersonRoleSignal>();
      for (const item of [...(primary.personRoles ?? []), ...subpages.flatMap((s) => s.personRoles ?? [])]) {
        const key = `${(item.personName ?? '').toLowerCase()}::${(item.roleDesignation ?? '').toLowerCase()}::${(item.email ?? '').toLowerCase()}`;
        if (!mergedMap.has(key)) {
          mergedMap.set(key, item);
        }
      }
      return Array.from(mergedMap.values()).slice(0, 20);
    })(),
    pageUrl: primary.pageUrl,
    visibleTextSample: combinedText,
  };
}
