import type { ContactRequirement, WebsiteFilter } from '../../shared/schemas';
import { resolveCategoryForNichePhrase, type ResolvedCustomCategorySpec } from './category-resolver';

export interface ParsedNaturalSearchQuery {
  rawPrompt: string;
  targetCount: number;
  industryPhrase: string;
  resolvedCategory: ResolvedCustomCategorySpec;
  isBuiltInCategory: boolean;
  city: string;
  state: string;
  country: string;
  websiteFilter: WebsiteFilter;
  contactRequirement: ContactRequirement;
  requestedServiceCodes: string[];
  summaryText: string;
  warnings: string[];
}

const BUILT_IN_CODES = new Set([
  'dental',
  'restaurant',
  'real-estate',
  'auto-workshop',
  'textile-manufacturing',
]);

const CITY_KNOWLEDGE: Array<{
  pattern: RegExp;
  city: string;
  state: string;
  country: string;
}> = [
  { pattern: /\btirupp?ur\b/i, city: 'Tiruppur', state: 'Tamil Nadu', country: 'IN' },
  { pattern: /\bcoimbatore\b/i, city: 'Coimbatore', state: 'Tamil Nadu', country: 'IN' },
  { pattern: /\bchennai\b/i, city: 'Chennai', state: 'Tamil Nadu', country: 'IN' },
  { pattern: /\bmadurai\b/i, city: 'Madurai', state: 'Tamil Nadu', country: 'IN' },
  { pattern: /\bsalem\b/i, city: 'Salem', state: 'Tamil Nadu', country: 'IN' },
  { pattern: /\bbengaluru\b|\bbangalore\b/i, city: 'Bengaluru', state: 'Karnataka', country: 'IN' },
  { pattern: /\bhyderabad\b/i, city: 'Hyderabad', state: 'Telangana', country: 'IN' },
  { pattern: /\bmumbai\b/i, city: 'Mumbai', state: 'Maharashtra', country: 'IN' },
  { pattern: /\bpune\b/i, city: 'Pune', state: 'Maharashtra', country: 'IN' },
  { pattern: /\bdelhi\b/i, city: 'New Delhi', state: 'Delhi', country: 'IN' },
  { pattern: /\bkochi\b/i, city: 'Kochi', state: 'Kerala', country: 'IN' },
  { pattern: /\baustin\b/i, city: 'Austin', state: 'Texas', country: 'US' },
  { pattern: /\bchicago\b/i, city: 'Chicago', state: 'Illinois', country: 'US' },
  { pattern: /\bdallas\b/i, city: 'Dallas', state: 'Texas', country: 'US' },
  { pattern: /\blos\s*ang(?:e|le|el)s?\b|\bla\b/i, city: 'Los Angeles', state: 'California', country: 'US' },
  { pattern: /\bnew york\b|\bnyc\b/i, city: 'New York', state: 'New York', country: 'US' },
  { pattern: /\bsan francisco\b/i, city: 'San Francisco', state: 'California', country: 'US' },
  { pattern: /\bsan diego\b/i, city: 'San Diego', state: 'California', country: 'US' },
  { pattern: /\bhouston\b/i, city: 'Houston', state: 'Texas', country: 'US' },
  { pattern: /\bphoenix\b/i, city: 'Phoenix', state: 'Arizona', country: 'US' },
  { pattern: /\bseattle\b/i, city: 'Seattle', state: 'Washington', country: 'US' },
  { pattern: /\bmiami\b/i, city: 'Miami', state: 'Florida', country: 'US' },
  { pattern: /\blondon\b/i, city: 'London', state: '', country: 'GB' },
  { pattern: /\bmanchester\b/i, city: 'Manchester', state: '', country: 'GB' },
  { pattern: /\bsydney\b/i, city: 'Sydney', state: 'NSW', country: 'AU' },
  { pattern: /\bmelbourne\b/i, city: 'Melbourne', state: 'VIC', country: 'AU' },
];

const COUNTRY_FALLBACK: Array<{ pattern: RegExp; country: string; defaultCity: string; defaultState: string }> = [
  { pattern: /\b(us|usa|united states)\b/i, country: 'US', defaultCity: 'Austin', defaultState: 'Texas' },
  { pattern: /\b(uk|united kingdom|england|britain)\b/i, country: 'GB', defaultCity: 'Manchester', defaultState: '' },
  { pattern: /\b(australia)\b/i, country: 'AU', defaultCity: 'Melbourne', defaultState: 'VIC' },
  { pattern: /\b(india|tamil nadu|karnataka|kerala|maharashtra)\b/i, country: 'IN', defaultCity: 'Tiruppur', defaultState: 'Tamil Nadu' },
];

/**
 * Deterministically parses a plain-English client search prompt into structured campaign criteria
 * supporting BOTH built-in categories and custom niches such as "furniture stores".
 */
export function parseNaturalLanguageSearchQuery(
  rawPrompt: string,
  availableServiceCodes: readonly string[] = [],
): ParsedNaturalSearchQuery {
  const text = rawPrompt.trim();
  const lower = text.toLowerCase();

  let targetCount = 50;
  const countMatch = text.match(/\b(\d{1,3})\b/);
  if (countMatch?.[1]) {
    const n = Number.parseInt(countMatch[1], 10);
    if (Number.isFinite(n) && n >= 1) {
      targetCount = Math.min(200, Math.max(1, n));
    }
  }

  let websiteFilter: WebsiteFilter = 'all';
  if (
    /\b(no websites?|without (?:a )?websites?|do not have (?:a )?websites?|don'?t have (?:a )?websites?|has no websites?|have no websites?|lacking (?:a )?websites?|missing (?:a )?websites?|no site)\b/i.test(
      lower,
    )
  ) {
    websiteFilter = 'no_website_found';
  } else if (/\b(outdated|old website|redesign|slow website|modernize|legacy)\b/i.test(lower)) {
    websiteFilter = 'possibly_outdated';
  } else if (/\b(broken|offline|inaccessible|down|error)\b/i.test(lower)) {
    websiteFilter = 'inaccessible';
  } else if (/\b(booking|appointment|reservation)\b/i.test(lower)) {
    websiteFilter = 'no_booking';
  }

  let contactRequirement: ContactRequirement = 'any';
  if (/\b(email|emails|email address|publicly listed business emails)\b/i.test(lower)) {
    contactRequirement = 'email';
  } else if (/\b(phone|whatsapp|mobile|call)\b/i.test(lower)) {
    contactRequirement = 'phone';
  }

  let city = '';
  let state = '';
  let country = 'IN';

  for (const knownCity of CITY_KNOWLEDGE) {
    if (knownCity.pattern.test(lower)) {
      city = knownCity.city;
      state = knownCity.state;
      country = knownCity.country;
      break;
    }
  }

  if (!city) {
    const locMatch = text.match(
      /\bin\s+([A-Za-z][A-Za-z\s.-]{1,45}?)(?:\s+(?:that|with|who|needing|need|for|without)\b|$)/i,
    );
    if (locMatch?.[1]) {
      const cleaned = locMatch[1].trim().replace(/[,.]+$/, '');
      const parts = cleaned.split(',').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2) {
        city = parts[0]!;
        state = parts[1]!;
      } else if (parts.length === 1 && !/^(us|usa|united states|india|uk|australia)$/i.test(parts[0]!)) {
        city = parts[0]!;
      }
    }
  }

  for (const cf of COUNTRY_FALLBACK) {
    if (cf.pattern.test(lower)) {
      country = cf.country;
      if (!city) {
        city = cf.defaultCity;
        state = cf.defaultState;
      }
      break;
    }
  }

  // Extract industry phrase prior to "in <location>" or constraint clause
  let industryPhrase = text;
  const industryMatch = text.match(
    /^(?:please\s+)?(?:find|search|get|show|discover|list)?\s*(?:me\s+)?(?:\d+\s+)?([A-Za-z0-9][A-Za-z0-9\s/&'-]{1,50}?)(?:\s+in\b|\s+across\b|\s+that\b|\s+with\b|\s+needing\b|$)/i,
  );
  if (industryMatch?.[1]) {
    industryPhrase = industryMatch[1]
      .replace(/^(us|usa|uk|indian|local)\s+/i, '')
      .trim();
  }
  if (!industryPhrase || /^(businesses|clients|companies|leads)$/i.test(industryPhrase)) {
    industryPhrase = 'Custom Businesses';
  }

  const resolvedCategory = resolveCategoryForNichePhrase(industryPhrase);
  const isBuiltInCategory = BUILT_IN_CODES.has(resolvedCategory.code);

  const requestedServiceCodes: string[] = [];
  if (/\b(ecommerce|e-commerce|online store|shopping|sell online)\b/i.test(lower) && availableServiceCodes.includes('ecommerce_setup')) {
    requestedServiceCodes.push('ecommerce_setup');
  }
  if (/\b(redesign|outdated|slow|modern)\b/i.test(lower) && availableServiceCodes.includes('website_redesign')) {
    requestedServiceCodes.push('website_redesign');
  }
  if (/\b(booking|appointment|reservation)\b/i.test(lower) && availableServiceCodes.includes('booking_system')) {
    requestedServiceCodes.push('booking_system');
  }
  if (/\b(automation|ai|workflow)\b/i.test(lower) && availableServiceCodes.includes('automation_ai')) {
    requestedServiceCodes.push('automation_ai');
  }
  if (/\b(web app|portal|dashboard)\b/i.test(lower) && availableServiceCodes.includes('web_application')) {
    requestedServiceCodes.push('web_application');
  }
  if (/\b(website|web development|no website|without a website)\b/i.test(lower) && availableServiceCodes.includes('business_website')) {
    if (!requestedServiceCodes.includes('business_website')) {
      requestedServiceCodes.push('business_website');
    }
  }
  if (requestedServiceCodes.length === 0 && availableServiceCodes.length > 0) {
    requestedServiceCodes.push(availableServiceCodes[0]!);
  }

  const warnings: string[] = [];
  if (!city) {
    warnings.push('Enter a specific city (for example: Tiruppur, Coimbatore, or Austin) for focused discovery.');
  }

  const filterLabel =
    websiteFilter === 'no_website_found'
      ? 'with no website found'
      : websiteFilter === 'possibly_outdated'
        ? 'with outdated websites'
        : websiteFilter === 'inaccessible'
          ? 'with broken/offline websites'
          : websiteFilter === 'no_booking'
            ? 'missing online booking'
            : 'with any website status';

  const summaryText = `Find up to ${targetCount} matching "${resolvedCategory.name}" leads in ${city || 'your target city'}${state ? `, ${state}` : ''} (${country}) ${filterLabel}${contactRequirement !== 'any' ? ` and ${contactRequirement} contact` : ''}.`;

  return {
    rawPrompt: text,
    targetCount,
    industryPhrase,
    resolvedCategory,
    isBuiltInCategory,
    city,
    state,
    country,
    websiteFilter,
    contactRequirement,
    requestedServiceCodes,
    summaryText,
    warnings,
  };
}
