import type { ContactRequirement, WebsiteFilter } from '../../shared/schemas';
import { resolveCategoryForNichePhrase, type ResolvedCustomCategorySpec } from './category-resolver';

export interface ParsedNaturalSearchQuery {
  rawPrompt: string;
  targetCount: number;
  businessName?: string;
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

function unicodeWordPattern(body: string, flags = 'iu'): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, flags);
}

const CITY_KNOWLEDGE: Array<{
  pattern: RegExp;
  city: string;
  state: string;
  country: string;
}> = [
  // India
  { pattern: unicodeWordPattern('tirupp?ur'), city: 'Tiruppur', state: 'Tamil Nadu', country: 'IN' },
  { pattern: unicodeWordPattern('coimbatore'), city: 'Coimbatore', state: 'Tamil Nadu', country: 'IN' },
  { pattern: unicodeWordPattern('chennai'), city: 'Chennai', state: 'Tamil Nadu', country: 'IN' },
  { pattern: unicodeWordPattern('madurai'), city: 'Madurai', state: 'Tamil Nadu', country: 'IN' },
  { pattern: unicodeWordPattern('salem'), city: 'Salem', state: 'Tamil Nadu', country: 'IN' },
  { pattern: unicodeWordPattern('bengaluru|bangalore'), city: 'Bengaluru', state: 'Karnataka', country: 'IN' },
  { pattern: unicodeWordPattern('hyderabad'), city: 'Hyderabad', state: 'Telangana', country: 'IN' },
  { pattern: unicodeWordPattern('mumbai'), city: 'Mumbai', state: 'Maharashtra', country: 'IN' },
  { pattern: unicodeWordPattern('pune'), city: 'Pune', state: 'Maharashtra', country: 'IN' },
  { pattern: unicodeWordPattern('new\\s+delhi|delhi'), city: 'New Delhi', state: 'Delhi', country: 'IN' },
  { pattern: unicodeWordPattern('kochi'), city: 'Kochi', state: 'Kerala', country: 'IN' },

  // United States
  { pattern: unicodeWordPattern('austin'), city: 'Austin', state: 'Texas', country: 'US' },
  { pattern: unicodeWordPattern('chicago'), city: 'Chicago', state: 'Illinois', country: 'US' },
  { pattern: unicodeWordPattern('dallas'), city: 'Dallas', state: 'Texas', country: 'US' },
  { pattern: unicodeWordPattern('los\\s*ang(?:e|le|el)s?|la'), city: 'Los Angeles', state: 'California', country: 'US' },
  { pattern: unicodeWordPattern('new\\s+york|nyc'), city: 'New York', state: 'New York', country: 'US' },
  { pattern: unicodeWordPattern('san\\s+francisco'), city: 'San Francisco', state: 'California', country: 'US' },
  { pattern: unicodeWordPattern('san\\s+diego'), city: 'San Diego', state: 'California', country: 'US' },
  { pattern: unicodeWordPattern('houston'), city: 'Houston', state: 'Texas', country: 'US' },
  { pattern: unicodeWordPattern('phoenix'), city: 'Phoenix', state: 'Arizona', country: 'US' },
  { pattern: unicodeWordPattern('seattle'), city: 'Seattle', state: 'Washington', country: 'US' },
  { pattern: unicodeWordPattern('miami'), city: 'Miami', state: 'Florida', country: 'US' },
  { pattern: unicodeWordPattern('boston'), city: 'Boston', state: 'Massachusetts', country: 'US' },
  { pattern: unicodeWordPattern('denver'), city: 'Denver', state: 'Colorado', country: 'US' },
  { pattern: unicodeWordPattern('atlanta'), city: 'Atlanta', state: 'Georgia', country: 'US' },

  // United Kingdom & Ireland
  { pattern: unicodeWordPattern('london'), city: 'London', state: '', country: 'GB' },
  { pattern: unicodeWordPattern('manchester'), city: 'Manchester', state: '', country: 'GB' },
  { pattern: unicodeWordPattern('birmingham'), city: 'Birmingham', state: '', country: 'GB' },
  { pattern: unicodeWordPattern('edinburgh'), city: 'Edinburgh', state: '', country: 'GB' },
  { pattern: unicodeWordPattern('dublin'), city: 'Dublin', state: '', country: 'IE' },

  // Australia & New Zealand
  { pattern: unicodeWordPattern('sydney'), city: 'Sydney', state: 'NSW', country: 'AU' },
  { pattern: unicodeWordPattern('melbourne'), city: 'Melbourne', state: 'VIC', country: 'AU' },
  { pattern: unicodeWordPattern('brisbane'), city: 'Brisbane', state: 'QLD', country: 'AU' },
  { pattern: unicodeWordPattern('perth'), city: 'Perth', state: 'WA', country: 'AU' },
  { pattern: unicodeWordPattern('auckland'), city: 'Auckland', state: '', country: 'NZ' },
  { pattern: unicodeWordPattern('wellington'), city: 'Wellington', state: '', country: 'NZ' },

  // Canada
  { pattern: unicodeWordPattern('toronto'), city: 'Toronto', state: 'ON', country: 'CA' },
  { pattern: unicodeWordPattern('vancouver'), city: 'Vancouver', state: 'BC', country: 'CA' },
  { pattern: unicodeWordPattern('montr[ée]al'), city: 'Montreal', state: 'QC', country: 'CA' },
  { pattern: unicodeWordPattern('calgary'), city: 'Calgary', state: 'AB', country: 'CA' },
  { pattern: unicodeWordPattern('ottawa'), city: 'Ottawa', state: 'ON', country: 'CA' },

  // Continental Europe
  { pattern: unicodeWordPattern('berlin'), city: 'Berlin', state: '', country: 'DE' },
  { pattern: unicodeWordPattern('munich|m[üu]nchen'), city: 'Munich', state: '', country: 'DE' },
  { pattern: unicodeWordPattern('hamburg'), city: 'Hamburg', state: '', country: 'DE' },
  { pattern: unicodeWordPattern('frankfurt'), city: 'Frankfurt', state: '', country: 'DE' },
  { pattern: unicodeWordPattern('cologne|k[öo]ln'), city: 'Cologne', state: '', country: 'DE' },
  { pattern: unicodeWordPattern('d[üu]sseldorf'), city: 'Düsseldorf', state: '', country: 'DE' },
  { pattern: unicodeWordPattern('paris'), city: 'Paris', state: '', country: 'FR' },
  { pattern: unicodeWordPattern('lyon'), city: 'Lyon', state: '', country: 'FR' },
  { pattern: unicodeWordPattern('marseille'), city: 'Marseille', state: '', country: 'FR' },
  { pattern: unicodeWordPattern('toulouse'), city: 'Toulouse', state: '', country: 'FR' },
  { pattern: unicodeWordPattern('nice'), city: 'Nice', state: '', country: 'FR' },
  { pattern: unicodeWordPattern('madrid'), city: 'Madrid', state: '', country: 'ES' },
  { pattern: unicodeWordPattern('barcelona'), city: 'Barcelona', state: '', country: 'ES' },
  { pattern: unicodeWordPattern('valencia'), city: 'Valencia', state: '', country: 'ES' },
  { pattern: unicodeWordPattern('rome|roma'), city: 'Rome', state: '', country: 'IT' },
  { pattern: unicodeWordPattern('milan|milano'), city: 'Milan', state: '', country: 'IT' },
  { pattern: unicodeWordPattern('amsterdam'), city: 'Amsterdam', state: '', country: 'NL' },
  { pattern: unicodeWordPattern('rotterdam'), city: 'Rotterdam', state: '', country: 'NL' },
  { pattern: unicodeWordPattern('z[üu]rich'), city: 'Zürich', state: '', country: 'CH' },
  { pattern: unicodeWordPattern('geneva|gen[èe]ve'), city: 'Geneva', state: '', country: 'CH' },
  { pattern: unicodeWordPattern('stockholm'), city: 'Stockholm', state: '', country: 'SE' },
  { pattern: unicodeWordPattern('lisbon|lisboa'), city: 'Lisbon', state: '', country: 'PT' },
  { pattern: unicodeWordPattern('warsaw|warszawa'), city: 'Warsaw', state: '', country: 'PL' },

  // Middle East, Asia-Pacific, Latin America, Africa
  { pattern: unicodeWordPattern('dubai'), city: 'Dubai', state: '', country: 'AE' },
  { pattern: unicodeWordPattern('abu\\s+dhabi'), city: 'Abu Dhabi', state: '', country: 'AE' },
  { pattern: unicodeWordPattern('singapore'), city: 'Singapore', state: '', country: 'SG' },
  { pattern: unicodeWordPattern('tokyo|東京'), city: 'Tokyo', state: '', country: 'JP' },
  { pattern: unicodeWordPattern('osaka|大阪'), city: 'Osaka', state: '', country: 'JP' },
  { pattern: unicodeWordPattern('kyoto|京都'), city: 'Kyoto', state: '', country: 'JP' },
  { pattern: unicodeWordPattern('seoul|서울'), city: 'Seoul', state: '', country: 'KR' },
  { pattern: unicodeWordPattern('s[ãa]o\\s+paulo'), city: 'São Paulo', state: 'SP', country: 'BR' },
  { pattern: unicodeWordPattern('rio\\s+de\\s+janeiro'), city: 'Rio de Janeiro', state: 'RJ', country: 'BR' },
  { pattern: unicodeWordPattern('mexico\\s+city|ciudad\\s+de\\s+m[ée]xico'), city: 'Mexico City', state: '', country: 'MX' },
  { pattern: unicodeWordPattern('guadalajara'), city: 'Guadalajara', state: '', country: 'MX' },
  { pattern: unicodeWordPattern('monterrey'), city: 'Monterrey', state: '', country: 'MX' },
  { pattern: unicodeWordPattern('cape\\s+town'), city: 'Cape Town', state: '', country: 'ZA' },
  { pattern: unicodeWordPattern('johannesburg'), city: 'Johannesburg', state: '', country: 'ZA' },
];

const COUNTRY_FALLBACK: Array<{
  pattern: RegExp;
  codePattern?: RegExp;
  country: string;
  defaultCity: string;
  defaultState: string;
}> = [
  {
    pattern: unicodeWordPattern('usa|united\\s+states|u\\.s\\.a?'),
    codePattern: unicodeWordPattern('US', 'u'),
    country: 'US',
    defaultCity: 'Austin',
    defaultState: 'Texas',
  },
  {
    pattern: unicodeWordPattern('united\\s+kingdom|england|britain|scotland|wales'),
    codePattern: unicodeWordPattern('UK|GB', 'u'),
    country: 'GB',
    defaultCity: 'Manchester',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('australia'),
    codePattern: unicodeWordPattern('AU', 'u'),
    country: 'AU',
    defaultCity: 'Melbourne',
    defaultState: 'VIC',
  },
  {
    pattern: unicodeWordPattern('india|tamil\\s+nadu|karnataka|kerala|maharashtra'),
    codePattern: unicodeWordPattern('IN', 'u'),
    country: 'IN',
    defaultCity: 'Tiruppur',
    defaultState: 'Tamil Nadu',
  },
  {
    pattern: unicodeWordPattern('canada'),
    codePattern: unicodeWordPattern('CA', 'u'),
    country: 'CA',
    defaultCity: 'Toronto',
    defaultState: 'ON',
  },
  {
    pattern: unicodeWordPattern('germany|deutschland'),
    codePattern: unicodeWordPattern('DE', 'u'),
    country: 'DE',
    defaultCity: 'Berlin',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('france'),
    codePattern: unicodeWordPattern('FR', 'u'),
    country: 'FR',
    defaultCity: 'Paris',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('spain|espa[ñn]a'),
    codePattern: unicodeWordPattern('ES', 'u'),
    country: 'ES',
    defaultCity: 'Madrid',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('italy|italia'),
    codePattern: unicodeWordPattern('IT', 'u'),
    country: 'IT',
    defaultCity: 'Milan',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('netherlands|holland|nederland'),
    codePattern: unicodeWordPattern('NL', 'u'),
    country: 'NL',
    defaultCity: 'Amsterdam',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('switzerland|schweiz|suisse'),
    codePattern: unicodeWordPattern('CH', 'u'),
    country: 'CH',
    defaultCity: 'Zürich',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('united\\s+arab\\s+emirates|uae'),
    codePattern: unicodeWordPattern('AE', 'u'),
    country: 'AE',
    defaultCity: 'Dubai',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('singapore'),
    codePattern: unicodeWordPattern('SG', 'u'),
    country: 'SG',
    defaultCity: 'Singapore',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('japan|日本'),
    codePattern: unicodeWordPattern('JP', 'u'),
    country: 'JP',
    defaultCity: 'Tokyo',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('brazil|brasil'),
    codePattern: unicodeWordPattern('BR', 'u'),
    country: 'BR',
    defaultCity: 'São Paulo',
    defaultState: 'SP',
  },
  {
    pattern: unicodeWordPattern('mexico|m[ée]xico'),
    codePattern: unicodeWordPattern('MX', 'u'),
    country: 'MX',
    defaultCity: 'Mexico City',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('new\\s+zealand'),
    codePattern: unicodeWordPattern('NZ', 'u'),
    country: 'NZ',
    defaultCity: 'Auckland',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('south\\s+africa'),
    codePattern: unicodeWordPattern('ZA', 'u'),
    country: 'ZA',
    defaultCity: 'Cape Town',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('ireland'),
    codePattern: unicodeWordPattern('IE', 'u'),
    country: 'IE',
    defaultCity: 'Dublin',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('sweden|sverige'),
    codePattern: unicodeWordPattern('SE', 'u'),
    country: 'SE',
    defaultCity: 'Stockholm',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('iceland|[íi]sland'),
    codePattern: unicodeWordPattern('IS', 'u'),
    country: 'IS',
    defaultCity: 'Reykjavik',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('south\\s+korea|korea'),
    codePattern: unicodeWordPattern('KR', 'u'),
    country: 'KR',
    defaultCity: 'Seoul',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('portugal'),
    codePattern: unicodeWordPattern('PT', 'u'),
    country: 'PT',
    defaultCity: 'Lisbon',
    defaultState: '',
  },
  {
    pattern: unicodeWordPattern('poland|polska'),
    codePattern: unicodeWordPattern('PL', 'u'),
    country: 'PL',
    defaultCity: 'Warsaw',
    defaultState: '',
  },
];

const GENERIC_CATEGORY_PHRASE_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:stores?|shops?|restaurants?|cafes?|caf[ée]s?|clinics?|dentists?|dental|salons?|spas?|agencies|companies|businesses|workshops?|hotels?|bakeries|pharmacies|gyms?|studios?|plumbers?|electricians?|lawyers?|doctors?|contractors?|dealers?|builders?|manufacturers?|suppliers?|services?|leads?|clients?|prospects?|real\\s+estate|textile\\s+manufacturing)$`,
  'iu',
);

function matchCountryToken(text: string): (typeof COUNTRY_FALLBACK)[number] | null {
  for (const cf of COUNTRY_FALLBACK) {
    if (cf.pattern.test(text) || cf.codePattern?.test(text)) {
      return cf;
    }
  }
  return null;
}

function stripCountryFromLocationPart(part: string): { text: string; country: string | null } {
  const trimmed = part.trim();
  for (const cf of COUNTRY_FALLBACK) {
    const patterns = [cf.pattern, ...(cf.codePattern ? [cf.codePattern] : [])];
    for (const pat of patterns) {
      const m = trimmed.match(pat);
      if (m && m.index !== undefined) {
        const withoutCountry = (
          trimmed.slice(0, m.index) + trimmed.slice(m.index + m[0].length)
        )
          .replace(/[,.\s]+$/, '')
          .replace(/^[,.\s]+/, '')
          .trim();
        return { text: withoutCountry, country: cf.country };
      }
    }
  }
  return { text: trimmed, country: null };
}

function extractExplicitCount(text: string): { targetCount: number; hasExplicitCount: boolean } {
  const verbCountMatch = text.match(
    /(?:find|search|get|show|discover|list|top|first|up\s+to)\s+(?:me\s+)?(\d{1,3})(?![\p{L}\p{N}])/iu,
  );
  if (verbCountMatch?.[1]) {
    const n = Number.parseInt(verbCountMatch[1], 10);
    if (Number.isFinite(n) && n >= 1) {
      return { targetCount: Math.min(200, Math.max(1, n)), hasExplicitCount: true };
    }
  }

  const leadingCountMatch = text.match(
    /^(\d{1,3})\s+(?!(?:st|nd|rd|th|street|ave|avenue|rd|road|blvd|boulevard|ln|lane|dr|drive|way|pl|place|ct|court)\b)(?![\p{L}\p{N}]+\s+(?:st|street|ave|avenue|rd|road|blvd|boulevard|ln|lane|dr|drive|way)\b)/iu,
  );
  if (leadingCountMatch?.[1]) {
    const n = Number.parseInt(leadingCountMatch[1], 10);
    if (Number.isFinite(n) && n >= 1) {
      return { targetCount: Math.min(200, Math.max(1, n)), hasExplicitCount: true };
    }
  }

  const nounCountMatch = text.match(
    /(?<![\p{L}\p{N}])(\d{1,3})\s+(?:leads|businesses|companies|results|clients|prospects|stores|shops|restaurants|clinics)(?![\p{L}\p{N}])/iu,
  );
  if (nounCountMatch?.[1]) {
    const n = Number.parseInt(nounCountMatch[1], 10);
    if (Number.isFinite(n) && n >= 1) {
      return { targetCount: Math.min(200, Math.max(1, n)), hasExplicitCount: true };
    }
  }

  return { targetCount: 50, hasExplicitCount: false };
}

/**
 * Deterministically parses a plain-English (and Unicode international) client search prompt
 * into structured campaign criteria supporting built-in categories, custom niches, and
 * business name + city/country queries.
 */
export function parseNaturalLanguageSearchQuery(
  rawPrompt: string,
  availableServiceCodes: readonly string[] = [],
): ParsedNaturalSearchQuery {
  const text = rawPrompt.trim();
  const lower = text.toLowerCase();

  const { targetCount, hasExplicitCount } = extractExplicitCount(text);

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
  let country = '';
  let matchedCityIdx = -1;

  for (const knownCity of CITY_KNOWLEDGE) {
    const m = text.match(knownCity.pattern);
    if (m && m.index !== undefined) {
      city = knownCity.city;
      state = knownCity.state;
      country = knownCity.country;
      matchedCityIdx = m.index;
      break;
    }
  }

  const locMatch = text.match(
    /(?:^|.*\s)(?:in|across|near)\s+([\p{L}][\p{L}\p{M}\s.,''-]{1,45}?)(?:\s+(?:that|with|without|who|needing|need|for)\b|$)/iu,
  );
  if (!city && locMatch?.[1]) {
    const cleaned = locMatch[1].trim().replace(/[,.]+$/, '');
    const parts = cleaned.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const firstPart = parts[0]!;
      const secondStripped = stripCountryFromLocationPart(parts.slice(1).join(', '));
      city = firstPart;
      if (secondStripped.country) {
        country = secondStripped.country;
      }
      if (secondStripped.text) {
        state = secondStripped.text;
      }
    } else if (parts.length === 1) {
      const stripped = stripCountryFromLocationPart(parts[0]!);
      if (stripped.country) {
        country = stripped.country;
      }
      if (stripped.text) {
        city = stripped.text;
      }
    }
  }

  const matchedCountry = matchCountryToken(text);
  if (matchedCountry) {
    if (!country || matchedCountry.country !== country) {
      country = matchedCountry.country;
    }
    if (!city) {
      city = matchedCountry.defaultCity;
      state = matchedCountry.defaultState;
    }
  }

  // Extract quoted business name if present
  const quotedMatch = text.match(/^["“]([^"”]{2,120})["”]/u);
  const explicitQuotedName = quotedMatch?.[1]?.trim();

  // Extract subject phrase (industry/niche or business name)
  const hasSearchVerb = /^(?:please\s+)?(?:find|search|get|show|discover|list)\b/iu.test(text);
  let subjectPhrase = text
    .replace(/^(?:please\s+)?(?:find|search|get|show|discover|list)\s+(?:me\s+)?(?:up\s+to\s+)?(?:\d{1,3}\s+)?/iu, '')
    .trim();
  if (hasExplicitCount && subjectPhrase === text) {
    subjectPhrase = subjectPhrase.replace(/^\d{1,3}\s+/u, '').trim();
  }

  // Strip trailing constraint clauses
  subjectPhrase = subjectPhrase
    .replace(/\s+(?:that\s+(?:do\s+not|don't|have|has)|without|lacking|missing|needing|who)\b.*$/iu, '')
    .replace(
      /\s+with\s+(?:no|outdated|old|slow|broken|offline|inaccessible|email|emails|phone|whatsapp|mobile|any|a\s+website)\b.*$/iu,
      '',
    )
    .trim();

  // Strip location clause ("in <city...>" or trailing "<city> <country>")
  const lastPrepMatch = subjectPhrase.match(/^(.*)\s+(?:in|across|near)\s+(.+)$/iu);
  if (
    lastPrepMatch?.[1] &&
    lastPrepMatch[2] &&
    ((city && lastPrepMatch[2].toLowerCase().includes(city.toLowerCase())) ||
      (locMatch?.[1] && lastPrepMatch[2].toLowerCase().includes(locMatch[1].trim().toLowerCase())))
  ) {
    subjectPhrase = lastPrepMatch[1].trim();
  } else if (matchedCityIdx >= 0) {
    // No preposition: e.g. "Boulangerie Dupont Paris France" -> strip trailing city/country
    for (const knownCity of CITY_KNOWLEDGE) {
      const cm = subjectPhrase.match(knownCity.pattern);
      if (cm && cm.index !== undefined && cm.index > 0) {
        subjectPhrase = subjectPhrase.slice(0, cm.index).trim();
        break;
      }
    }
  }

  // Also strip any trailing standalone country name/code from subjectPhrase
  if (country) {
    const strippedEnd = stripCountryFromLocationPart(subjectPhrase);
    if (strippedEnd.country === country && strippedEnd.text.length >= 2) {
      subjectPhrase = strippedEnd.text;
    }
  }
  subjectPhrase = subjectPhrase.replace(/[,.\s]+$/, '').trim();

  if (explicitQuotedName) {
    subjectPhrase = explicitQuotedName;
  }

  let businessName: string | undefined;
  const isGenericCategory = GENERIC_CATEGORY_PHRASE_PATTERN.test(subjectPhrase);
  if (explicitQuotedName) {
    businessName = explicitQuotedName;
  } else if (
    !hasExplicitCount &&
    !hasSearchVerb &&
    websiteFilter === 'all' &&
    contactRequirement === 'any' &&
    !isGenericCategory &&
    subjectPhrase.length >= 2 &&
    Boolean(city || country)
  ) {
    businessName = subjectPhrase;
  }

  let industryPhrase = businessName
    ? subjectPhrase
    : subjectPhrase.replace(/^(us|usa|uk|indian|local)\s+/iu, '').trim();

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
    warnings.push('Enter a specific city (for example: Tiruppur, Austin, or Paris) for focused discovery.');
  }
  if (city && !country) {
    warnings.push('Specify a country (for example: US, FR, GB, IN) for unambiguous area lookup.');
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

  const targetLabel = businessName ? `business "${businessName}"` : `"${resolvedCategory.name}" leads`;
  const countryLabel = country || 'Country unspecified';
  const summaryText = `Find up to ${targetCount} matching ${targetLabel} in ${city || 'your target city'}${state ? `, ${state}` : ''} (${countryLabel}) ${filterLabel}${contactRequirement !== 'any' ? ` and ${contactRequirement} contact` : ''}.`;

  return {
    rawPrompt: text,
    targetCount,
    ...(businessName ? { businessName } : {}),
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
