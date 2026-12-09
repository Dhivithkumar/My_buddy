export interface ResolvedCustomCategorySpec {
  code: string;
  name: string;
  description: string;
  osmTags: string[];
  overtureTerms: string[];
  fsqTerms: string[];
  wikidataTerms: string[];
}

interface NicheCatalogPreset {
  code: string;
  name: string;
  keywords: string[];
  osmTags: string[];
  overtureTerms: string[];
  fsqTerms: string[];
  wikidataTerms: string[];
}

const KNOWN_NICHE_PRESETS: readonly NicheCatalogPreset[] = [
  {
    code: 'dental',
    name: 'Dental',
    keywords: ['dentist', 'dental', 'orthodontist', 'dental clinic'],
    osmTags: ['amenity=dentist', 'healthcare=dentist'],
    overtureTerms: ['dentist', 'orthodontist', 'dental_clinic', 'oral_surgeon'],
    fsqTerms: ['dentist', 'dental'],
    wikidataTerms: ['dentistry', 'dental clinic'],
  },
  {
    code: 'restaurant',
    name: 'Restaurant',
    keywords: ['restaurant', 'cafe', 'coffee shop', 'bakery', 'bistro', 'diner', 'food'],
    osmTags: ['amenity=restaurant', 'amenity=cafe', 'amenity=fast_food'],
    overtureTerms: ['restaurant', 'cafe', 'fast_food_restaurant', 'bakery', 'coffee_shop'],
    fsqTerms: ['restaurant', 'cafe', 'bakery', 'coffee', 'diner', 'fast food'],
    wikidataTerms: ['restaurant', 'cafe'],
  },
  {
    code: 'real-estate',
    name: 'Real estate',
    keywords: ['real estate', 'realtor', 'property', 'estate agent', 'broker'],
    osmTags: ['office=estate_agent'],
    overtureTerms: ['real_estate_agent', 'real_estate_agency', 'property_management'],
    fsqTerms: ['real estate', 'property'],
    wikidataTerms: ['real estate agency'],
  },
  {
    code: 'auto-workshop',
    name: 'Auto workshop',
    keywords: ['auto workshop', 'car repair', 'auto repair', 'mechanic', 'garage', 'car service'],
    osmTags: ['shop=car_repair'],
    overtureTerms: ['auto_repair', 'car_repair', 'tire_shop', 'auto_detailing'],
    fsqTerms: ['auto repair', 'automotive', 'car repair', 'garage', 'mechanic'],
    wikidataTerms: ['automobile repair shop'],
  },
  {
    code: 'textile-manufacturing',
    name: 'Textile/manufacturing',
    keywords: ['textile', 'garment', 'apparel', 'knitwear', 'factory', 'manufacturing', 'tailor'],
    osmTags: ['craft=tailor', 'shop=clothes', 'industrial=factory', 'man_made=works'],
    overtureTerms: ['textile', 'clothing_manufacturer', 'garment', 'tailor', 'apparel', 'manufacturing'],
    fsqTerms: ['textile', 'apparel', 'garment', 'clothing', 'tailor', 'factory'],
    wikidataTerms: ['textile industry', 'clothing industry', 'manufacturer'],
  },
  {
    code: 'furniture-stores',
    name: 'Furniture Stores',
    keywords: ['furniture', 'furniture store', 'furniture shop', 'mattress', 'sofa', 'carpentry', 'interior'],
    osmTags: ['shop=furniture', 'shop=interior_decoration', 'craft=carpenter'],
    overtureTerms: ['furniture_store', 'home_furnishings', 'mattress_store', 'interior_design'],
    fsqTerms: ['furniture', 'home furnishings', 'mattress', 'interior'],
    wikidataTerms: ['furniture retailer', 'furniture store', 'furniture maker'],
  },
  {
    code: 'medical-clinics',
    name: 'Medical Clinics & Doctors',
    keywords: ['clinic', 'medical clinic', 'hospital', 'doctor', 'healthcare', 'physiotherapy', 'diagnostics'],
    osmTags: ['amenity=clinic', 'amenity=doctors', 'healthcare=clinic', 'healthcare=doctor'],
    overtureTerms: ['medical_clinic', 'doctor', 'hospital', 'physiotherapist'],
    fsqTerms: ['clinic', 'doctor', 'medical center', 'hospital', 'healthcare'],
    wikidataTerms: ['clinic', 'medical center', 'hospital'],
  },
  {
    code: 'beauty-salons',
    name: 'Beauty Salons & Spas',
    keywords: ['salon', 'beauty salon', 'hairdresser', 'barber', 'spa', 'parlour', 'parlor'],
    osmTags: ['shop=hairdresser', 'shop=beauty', 'leisure=spa'],
    overtureTerms: ['beauty_salon', 'hair_salon', 'barber_shop', 'day_spa'],
    fsqTerms: ['salon', 'hairdresser', 'barber', 'spa', 'beauty'],
    wikidataTerms: ['beauty salon', 'hair salon'],
  },
  {
    code: 'fitness-gyms',
    name: 'Fitness Centers & Gyms',
    keywords: ['gym', 'fitness', 'yoga', 'pilates', 'crossfit', 'sports club'],
    osmTags: ['leisure=fitness_centre', 'leisure=sports_centre'],
    overtureTerms: ['gym', 'fitness_center', 'yoga_studio'],
    fsqTerms: ['gym', 'fitness', 'yoga', 'sports club'],
    wikidataTerms: ['fitness center', 'gym'],
  },
  {
    code: 'jewellery-stores',
    name: 'Jewellery Stores',
    keywords: ['jewellery', 'jewelry', 'gold shop', 'diamond', 'jeweler'],
    osmTags: ['shop=jewelry', 'craft=jeweller'],
    overtureTerms: ['jewelry_store', 'jeweler'],
    fsqTerms: ['jewelry', 'jeweler'],
    wikidataTerms: ['jewelry store'],
  },
  {
    code: 'electronics-appliances',
    name: 'Electronics & Computer Stores',
    keywords: ['electronics', 'computer', 'mobile shop', 'laptop', 'appliance', 'electrical'],
    osmTags: ['shop=electronics', 'shop=computer', 'shop=mobile_phone', 'shop=appliance'],
    overtureTerms: ['electronics_store', 'computer_store', 'mobile_phone_store'],
    fsqTerms: ['electronics', 'computer store', 'mobile phone'],
    wikidataTerms: ['electronics store'],
  },
  {
    code: 'hotels-lodging',
    name: 'Hotels & Resorts',
    keywords: ['hotel', 'resort', 'lodge', 'guest house', 'hostel', 'homestay'],
    osmTags: ['tourism=hotel', 'tourism=guest_house', 'tourism=resort'],
    overtureTerms: ['hotel', 'resort', 'bed_and_breakfast', 'motel'],
    fsqTerms: ['hotel', 'resort', 'lodging', 'guest house'],
    wikidataTerms: ['hotel', 'resort'],
  },
  {
    code: 'legal-accounting',
    name: 'Law & Accounting Firms',
    keywords: ['lawyer', 'law firm', 'advocate', 'attorney', 'accountant', 'chartered accountant', 'tax', 'consultant'],
    osmTags: ['office=lawyer', 'office=accountant', 'office=tax_advisor', 'office=company'],
    overtureTerms: ['lawyer', 'law_firm', 'accountant', 'accounting_firm', 'tax_service'],
    fsqTerms: ['lawyer', 'law firm', 'accountant', 'accounting'],
    wikidataTerms: ['law firm', 'accounting firm'],
  },
  {
    code: 'construction-hardware',
    name: 'Hardware & Building Materials',
    keywords: ['hardware', 'building material', 'timber', 'tiles', 'plumber', 'construction', 'contractor'],
    osmTags: ['shop=hardware', 'shop=doityourself', 'office=construction_company', 'craft=builder'],
    overtureTerms: ['hardware_store', 'building_material_store', 'contractor', 'construction_service'],
    fsqTerms: ['hardware', 'building supply', 'contractor', 'construction'],
    wikidataTerms: ['hardware store', 'construction company'],
  },
  {
    code: 'education-training',
    name: 'Schools, Coaching & Training',
    keywords: ['coaching', 'tuition', 'training center', 'academy', 'college', 'school', 'institute'],
    osmTags: ['amenity=school', 'amenity=college', 'amenity=language_school', 'amenity=training'],
    overtureTerms: ['training_center', 'tutoring_center', 'school', 'college', 'vocational_school'],
    fsqTerms: ['school', 'college', 'training', 'academy'],
    wikidataTerms: ['school', 'college', 'educational institution'],
  },
];

export function slugifyCategoryCode(rawLabel: string): string {
  const cleaned = rawLabel
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'custom-business';
}

function toTitleCase(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Resolves any user niche phrase (e.g., "furniture stores", "dental", "chartered accountants")
 * into structured OSM tags, Overture/Foursquare keywords, and Wikidata terms.
 */
export function resolveCategoryForNichePhrase(rawPhrase: string): ResolvedCustomCategorySpec {
  const trimmed = rawPhrase.trim();
  const lower = trimmed.toLowerCase();

  for (const preset of KNOWN_NICHE_PRESETS) {
    if (
      preset.code === lower ||
      preset.name.toLowerCase() === lower ||
      preset.keywords.some((kw) => lower.includes(kw))
    ) {
      return {
        code: preset.code,
        name: preset.name,
        description: `${preset.name} and related local service businesses.`,
        osmTags: [...preset.osmTags],
        overtureTerms: [...preset.overtureTerms],
        fsqTerms: [...preset.fsqTerms],
        wikidataTerms: [...preset.wikidataTerms],
      };
    }
  }

  // Generic safe fallback for arbitrary custom niches using keyword search + broad commercial tags
  const code = slugifyCategoryCode(trimmed);
  const name = toTitleCase(trimmed) || 'Custom Businesses';
  const tokens = lower
    .replace(/\b(store|stores|shop|shops|business|businesses|service|services|company|companies|near|with)\b/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 3);

  const searchTerms = Array.from(new Set([lower, lower.replace(/\s+/g, '_'), ...tokens])).slice(0, 6);
  const tagCandidates: string[] = [];
  for (const token of tokens.slice(0, 2)) {
    const safeToken = token.replace(/[^a-z0-9_]/g, '');
    if (safeToken.length >= 3) {
      tagCandidates.push(`shop=${safeToken}`, `office=${safeToken}`);
    }
  }
  if (tagCandidates.length === 0) {
    tagCandidates.push('shop=*', 'office=company');
  }

  return {
    code,
    name,
    description: `Custom category for ${name}.`,
    osmTags: Array.from(new Set(tagCandidates)),
    overtureTerms: searchTerms,
    fsqTerms: searchTerms.map((t) => t.replace(/_/g, ' ')),
    wikidataTerms: searchTerms.map((t) => t.replace(/_/g, ' ')),
  };
}
