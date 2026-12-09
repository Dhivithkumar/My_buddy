import type { ContactRequirement, WebsiteFilter } from '../../../shared/schemas';

export interface InterpretedClientSearch {
  rawPrompt: string;
  targetCount: number;
  industryPhrase: string;
  matchedCategoryCode: string | null;
  city: string;
  state: string;
  country: string;
  websiteFilter: WebsiteFilter;
  contactRequirement: ContactRequirement;
  requestedServiceCodes: string[];
  notes: string[];
}

const KNOWN_CATEGORY_HINTS: Array<{
  code: string;
  label: string;
  keywords: string[];
}> = [
  {
    code: 'textile-manufacturing',
    label: 'Textile & Manufacturing',
    keywords: ['textile', 'garment', 'apparel', 'knitwear', 'factory', 'manufacturing', 'tailor'],
  },
  {
    code: 'restaurant',
    label: 'Restaurants & Cafes',
    keywords: ['restaurant', 'restaurants', 'cafe', 'cafes', 'bakery', 'food', 'hotel'],
  },
  {
    code: 'dental',
    label: 'Dental Clinics',
    keywords: ['dental', 'dentist', 'dentists', 'orthodontist', 'dental clinic'],
  },
  {
    code: 'real-estate',
    label: 'Real Estate Agencies',
    keywords: ['real estate', 'realtor', 'property', 'estate agent'],
  },
  {
    code: 'auto-workshop',
    label: 'Auto Workshops',
    keywords: ['auto', 'car repair', 'workshop', 'garage', 'mechanic', 'car service'],
  },
];

const COUNTRY_HINTS: Array<{ pattern: RegExp; code: string; defaultState?: string }> = [
  { pattern: /\b(india|tiruppur|tirupur|coimbatore|chennai|bengaluru|bangalore|mumbai|delhi|hyderabad|kochi|pune|madurai)\b/i, code: 'IN' },
  { pattern: /\b(us|usa|united states|texas|austin|california|new york|florida|chicago)\b/i, code: 'US' },
  { pattern: /\b(uk|united kingdom|england|london|manchester|birmingham|scotland)\b/i, code: 'GB' },
  { pattern: /\b(australia|sydney|melbourne|brisbane|perth)\b/i, code: 'AU' },
];

/**
 * Interprets a plain-English client search query for Milestone 1 preview & pre-fill.
 * Full custom-niche DB/OpenStreetMap tag generation is added in Milestone 2.
 */
export function interpretNaturalLanguageSearch(
  rawPrompt: string,
  availableServiceCodes: readonly string[],
): InterpretedClientSearch {
  const text = rawPrompt.trim();
  const lower = text.toLowerCase();

  let targetCount = 50;
  const countMatch = text.match(/\b(\d{1,3})\b/);
  if (countMatch?.[1]) {
    const parsed = Number.parseInt(countMatch[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      targetCount = Math.min(200, Math.max(1, parsed));
    }
  }

  let websiteFilter: WebsiteFilter = 'all';
  if (/\b(no website|without a website|without websites|do not have a website|don't have a website)\b/i.test(lower)) {
    websiteFilter = 'no_website_found';
  } else if (/\b(outdated|old website|redesign|slow website|modernize)\b/i.test(lower)) {
    websiteFilter = 'possibly_outdated';
  } else if (/\b(broken|offline|inaccessible|down)\b/i.test(lower)) {
    websiteFilter = 'inaccessible';
  } else if (/\b(booking|appointment|reservation)\b/i.test(lower)) {
    websiteFilter = 'no_booking';
  }

  let contactRequirement: ContactRequirement = 'any';
  if (/\b(email|emails|mail)\b/i.test(lower)) {
    contactRequirement = 'email';
  } else if (/\b(phone|whatsapp|call|mobile)\b/i.test(lower)) {
    contactRequirement = 'phone';
  }

  let country = 'IN';
  for (const hint of COUNTRY_HINTS) {
    if (hint.pattern.test(lower)) {
      country = hint.code;
      break;
    }
  }

  let city = '';
  let state = '';
  const inLocMatch = text.match(
    /\bin\s+([A-Za-z][A-Za-z\s.-]{1,40}?)(?:\s+(?:with|that|who|needing|need|for|without)\b|$)/i,
  );
  if (inLocMatch?.[1]) {
    const rawPlace = inLocMatch[1].trim().replace(/[,.]+$/, '');
    const parts = rawPlace.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 1) {
      const p0 = parts[0]!;
      if (/^(us|usa|united states|india|uk|united kingdom|australia)$/i.test(p0)) {
        city = p0 === 'US' || p0.toUpperCase() === 'USA' ? 'Austin' : '';
      } else {
        city = p0;
      }
    } else if (parts.length >= 2) {
      city = parts[0]!;
      state = parts[1]!;
    }
  }

  if (/\btiruppur\b|\btirupur\b/i.test(lower) && !state) {
    city = 'Tiruppur';
    state = 'Tamil Nadu';
    country = 'IN';
  } else if (/\bcoimbatore\b/i.test(lower) && !state) {
    city = 'Coimbatore';
    state = 'Tamil Nadu';
    country = 'IN';
  }

  let matchedCategoryCode: string | null = null;
  let industryPhrase = 'Local Businesses';
  for (const cat of KNOWN_CATEGORY_HINTS) {
    if (cat.keywords.some((kw) => lower.includes(kw))) {
      matchedCategoryCode = cat.code;
      industryPhrase = cat.label;
      break;
    }
  }

  if (!matchedCategoryCode) {
    const phraseMatch = text.match(
      /^(?:find|search|get|show)?\s*(?:\d+\s+)?([A-Za-z][A-Za-z\s/-]{2,40}?)(?:\s+in\b|\s+that\b|\s+with\b|$)/i,
    );
    if (phraseMatch?.[1]) {
      industryPhrase = phraseMatch[1].trim();
    }
  }

  const serviceHints: string[] = [];
  if (/\b(ecommerce|e-commerce|online store|shop)\b/i.test(lower) && availableServiceCodes.includes('ecommerce_setup')) {
    serviceHints.push('ecommerce_setup');
  }
  if (/\b(redesign|outdated|slow|modern)\b/i.test(lower) && availableServiceCodes.includes('website_redesign')) {
    serviceHints.push('website_redesign');
  }
  if (/\b(booking|appointment|reservation)\b/i.test(lower) && availableServiceCodes.includes('booking_system')) {
    serviceHints.push('booking_system');
  }
  if (serviceHints.length === 0 && availableServiceCodes.length > 0) {
    serviceHints.push(availableServiceCodes[0]!);
  }

  const notes: string[] = [];
  if (!matchedCategoryCode) {
    notes.push(
      `Live map search currently supports Dental, Restaurants, Real Estate, Auto Workshops, and Textile/Manufacturing. For "${industryPhrase}", use Import Spreadsheet / CSV right below, or wait for Milestone 2 custom-niche map support.`,
    );
  }
  if (!city) {
    notes.push('Enter a target city below (for example: Tiruppur, Coimbatore, or Austin) before starting discovery.');
  }

  return {
    rawPrompt: text,
    targetCount,
    industryPhrase,
    matchedCategoryCode,
    city,
    state,
    country,
    websiteFilter,
    contactRequirement,
    requestedServiceCodes: serviceHints,
    notes,
  };
}
