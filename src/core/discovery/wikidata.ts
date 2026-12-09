import { z } from 'zod';
import type { BoundingBox, DiscoveryRawCandidate } from './types';

const WikidataBindingValueSchema = z
  .object({
    value: z.string(),
  })
  .passthrough();

const WikidataResponseSchema = z
  .object({
    results: z.object({
      bindings: z.array(
        z
          .object({
            item: WikidataBindingValueSchema,
            itemLabel: WikidataBindingValueSchema.optional(),
            website: WikidataBindingValueSchema.optional(),
            phone: WikidataBindingValueSchema.optional(),
            coord: WikidataBindingValueSchema.optional(),
            desc: WikidataBindingValueSchema.optional(),
          })
          .passthrough(),
      ),
    }),
  })
  .passthrough();

const DEFAULT_WIKIDATA_LANGUAGES = [
  '[AUTO_LANGUAGE]',
  'mul',
  'en',
  'fr',
  'de',
  'es',
  'it',
  'nl',
  'pt',
  'ja',
  'zh',
  'ar',
  'hi',
  'ta',
] as const;

/**
 * Builds a polite, bounded Wikidata SPARQL query (CC0-1.0 licence) for organizations/businesses
 * inside a bounding box that have an official website (P856) or keyword match.
 */
export function buildWikidataBboxSparqlQuery(input: {
  bbox: BoundingBox;
  keywords: readonly string[];
  limit?: number;
  languages?: readonly string[];
}): string {
  const limit = Math.max(1, Math.min(100, input.limit ?? 40));
  const cleanKeywords = input.keywords
    .map((k) => k.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim())
    .filter((k) => k.length >= 2)
    .slice(0, 5);

  const kwRegex = cleanKeywords.length > 0 ? cleanKeywords.join('|') : '';
  const kwFilterClause = kwRegex
    ? `FILTER(REGEX(CONCAT(LCASE(STR(?itemLabel)), " ", LCASE(COALESCE(STR(?desc), ""))), "${kwRegex}"))`
    : '';

  const languages = (input.languages && input.languages.length > 0
    ? input.languages
    : DEFAULT_WIKIDATA_LANGUAGES
  )
    .map((lang) => lang.trim().replace(/[^a-zA-Z0-9_[\]-]/g, ''))
    .filter(Boolean);
  const languageParam = languages.length > 0 ? languages.join(',') : '[AUTO_LANGUAGE],mul,en';

  return `
SELECT DISTINCT ?item ?itemLabel ?website ?phone ?coord ?desc WHERE {
  ?item wdt:P31/wdt:P279* wd:Q4830453 .
  SERVICE wikibase:box {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:cornerWest "Point(${input.bbox.minLon} ${input.bbox.minLat})"^^geo:wktLiteral .
    bd:serviceParam wikibase:cornerEast "Point(${input.bbox.maxLon} ${input.bbox.maxLat})"^^geo:wktLiteral .
  }
  OPTIONAL { ?item wdt:P856 ?website . }
  OPTIONAL { ?item wdt:P1329 ?phone . }
  SERVICE wikibase:label {
    bd:serviceParam wikibase:language "${languageParam}" .
    ?item rdfs:label ?itemLabel .
    ?item schema:description ?desc .
  }
  ${kwFilterClause}
}
LIMIT ${limit}
`.trim();
}

function parseWktPoint(raw: string | undefined): { lat: number | null; lon: number | null } {
  if (!raw) return { lat: null, lon: null };
  const match = raw.match(/Point\((-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)/i);
  if (!match?.[1] || !match?.[2]) return { lat: null, lon: null };
  const lon = Number(match[1]);
  const lat = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { lat: null, lon: null };
  return { lat, lon };
}

export function parseWikidataSparqlResponse(
  rawJson: unknown,
  options: {
    categoryCode: string;
    city: string;
    state?: string;
    countryCode: string | null;
  },
): DiscoveryRawCandidate[] {
  const parsed = WikidataResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new Error('Wikidata SPARQL returned an unexpected response shape.');
  }

  const candidates: DiscoveryRawCandidate[] = [];
  for (const row of parsed.data.results.bindings) {
    const label = row.itemLabel?.value?.trim();
    const itemUri = row.item.value.trim();
    if (!label || /^Q\d+$/.test(label)) {
      continue;
    }

    const qidMatch = itemUri.match(/(Q\d+)$/);
    const sourceRef = qidMatch?.[1] ?? itemUri;
    const { lat, lon } = parseWktPoint(row.coord?.value);

    candidates.push({
      sourceCode: 'wikidata',
      sourceRef,
      recordLicence: 'CC0-1.0',
      displayName: label,
      categoryCode: options.categoryCode,
      lat,
      lon,
      address: {
        ...(options.city ? { locality: options.city } : {}),
        ...(options.state ? { region: options.state } : {}),
        ...(options.countryCode ? { countryCode: options.countryCode } : {}),
      },
      city: options.city || null,
      state: options.state || null,
      countryCode: options.countryCode,
      phoneRaw: row.phone?.value?.trim() || null,
      websiteRaw: row.website?.value?.trim() || null,
      emailRaw: null,
      notes: row.desc?.value?.trim() || null,
      rawPayload: row,
    });
  }

  return candidates;
}
