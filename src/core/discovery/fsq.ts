import type { BoundingBox, DiscoveryRawCandidate } from './types';

export const FOURSQUARE_CATEGORY_MAP: Record<string, readonly string[]> = {
  dental: ['dentist', 'dental'],
  restaurant: ['restaurant', 'cafe', 'bakery', 'coffee', 'diner', 'fast food'],
  'real-estate': ['real estate', 'property'],
  'auto-workshop': ['auto repair', 'automotive', 'car repair', 'garage', 'mechanic'],
  'textile-manufacturing': ['textile', 'apparel', 'garment', 'clothing', 'tailor', 'factory'],
};

export interface FoursquareSqlQuery {
  sql: string;
  params: Array<string | number>;
}

/**
 * Builds a parameterized DuckDB query over Foursquare OS Places Parquet files,
 * excluding rows that carry a confirmed `date_closed` value.
 */
export function buildFoursquareParquetSql(
  parquetPath: string,
  options: {
    bbox?: BoundingBox;
    countryCode?: string;
    categoryCodes?: readonly string[];
    customCategoryTerms?: Record<string, readonly string[]>;
    businessName?: string;
    limit?: number;
    offset?: number;
  } = {},
): FoursquareSqlQuery {
  const params: Array<string | number> = [parquetPath];
  const whereClauses: string[] = [
    "(date_closed IS NULL OR TRIM(CAST(date_closed AS VARCHAR)) = '')",
  ];

  if (options.bbox) {
    const pMinLon = params.push(options.bbox.minLon);
    const pMaxLon = params.push(options.bbox.maxLon);
    const pMinLat = params.push(options.bbox.minLat);
    const pMaxLat = params.push(options.bbox.maxLat);
    whereClauses.push(
      `(latitude >= $${pMinLat} AND latitude <= $${pMaxLat} AND longitude >= $${pMinLon} AND longitude <= $${pMaxLon})`,
    );
  }

  if (options.countryCode) {
    const pCountry = params.push(options.countryCode.trim().toUpperCase());
    whereClauses.push(`UPPER(COALESCE(country, '')) = $${pCountry}`);
  }

  if (options.categoryCodes && options.categoryCodes.length > 0) {
    const terms = Array.from(
      new Set(
        options.categoryCodes.flatMap(
          (code) =>
            options.customCategoryTerms?.[code] ??
            FOURSQUARE_CATEGORY_MAP[code] ?? [code.replace(/-/g, ' ')],
        ),
      ),
    );
    if (terms.length > 0) {
      const catConds: string[] = [];
      for (const term of terms) {
        const pTerm = params.push(`%${term.toLowerCase()}%`);
        catConds.push(`LOWER(CAST(fsq_category_labels AS VARCHAR)) LIKE $${pTerm}`);
      }
      whereClauses.push(`(${catConds.join(' OR ')})`);
    }
  }

  const businessNameNeedle = options.businessName?.trim();
  if (businessNameNeedle) {
    const pName = params.push(`%${businessNameNeedle.toLowerCase()}%`);
    whereClauses.push(`LOWER(COALESCE(name, '')) LIKE $${pName}`);
  }

  const limit = Math.max(1, Math.min(2000, options.limit ?? 200));
  const pLimit = params.push(limit);
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const offsetClause = offset > 0 ? `\n    OFFSET $${params.push(offset)}` : '';

  const sql = `
    SELECT
      fsq_place_id,
      name,
      latitude,
      longitude,
      address,
      locality,
      region,
      postcode,
      country,
      tel,
      website,
      email,
      facebook_id,
      instagram,
      twitter,
      fsq_category_labels,
      date_created,
      date_refreshed,
      date_closed
    FROM read_parquet($1)
    WHERE ${whereClauses.join(' AND ')}
    LIMIT $${pLimit}${offsetClause}
  `;

  return { sql, params };
}

function cleanOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function inferMyBuddyCategoryFromFoursquare(
  labels: unknown,
  fallbackCategoryCode: string,
): string {
  const labelText = Array.isArray(labels)
    ? labels.join(' ').toLowerCase()
    : typeof labels === 'string'
      ? labels.toLowerCase()
      : '';

  if (!labelText.trim()) {
    return fallbackCategoryCode;
  }

  for (const [myBuddyCat, keywords] of Object.entries(FOURSQUARE_CATEGORY_MAP)) {
    if (keywords.some((kw) => labelText.includes(kw))) {
      return myBuddyCat;
    }
  }
  return fallbackCategoryCode;
}

/**
 * Maps a Foursquare OS Places record into DiscoveryRawCandidate.
 * Drops records with a confirmed `date_closed` and never infers that a missing
 * `date_closed` proves the business is open.
 */
export function mapFoursquareRowToCandidate(
  row: Record<string, unknown>,
  fallbackCategoryCode: string,
): DiscoveryRawCandidate | null {
  const dateClosed = row.date_closed;
  if (dateClosed !== null && dateClosed !== undefined && String(dateClosed).trim() !== '') {
    return null;
  }

  const fsqId = cleanOptionalString(row.fsq_place_id);
  const name = cleanOptionalString(row.name);
  if (!fsqId || !name) {
    return null;
  }

  const lat =
    typeof row.latitude === 'number' && Number.isFinite(row.latitude) ? row.latitude : null;
  const lon =
    typeof row.longitude === 'number' && Number.isFinite(row.longitude) ? row.longitude : null;

  const street = cleanOptionalString(row.address);
  const locality = cleanOptionalString(row.locality);
  const region = cleanOptionalString(row.region);
  const postcode = cleanOptionalString(row.postcode);
  const countryCode = cleanOptionalString(row.country)?.toUpperCase() ?? null;
  const freeform = [street, locality, region, postcode].filter(Boolean).join(', ');

  return {
    sourceCode: 'foursquare_os',
    sourceRef: fsqId,
    recordLicence: 'Apache-2.0',
    displayName: name,
    categoryCode: inferMyBuddyCategoryFromFoursquare(
      row.fsq_category_labels,
      fallbackCategoryCode,
    ),
    lat,
    lon,
    address: {
      ...(freeform ? { freeform } : {}),
      ...(street ? { street } : {}),
      ...(locality ? { locality } : {}),
      ...(region ? { region } : {}),
      ...(postcode ? { postcode } : {}),
      ...(countryCode ? { countryCode } : {}),
    },
    city: locality,
    state: region,
    countryCode,
    phoneRaw: cleanOptionalString(row.tel),
    websiteRaw: cleanOptionalString(row.website),
    emailRaw: cleanOptionalString(row.email),
    notes: null,
    rawPayload: row,
  };
}
