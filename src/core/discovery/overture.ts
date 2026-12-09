import type { BoundingBox, DiscoveryRawCandidate } from './types';

export interface OvertureSchemaCapabilities {
  hasTaxonomy: boolean;
  hasBasicCategory: boolean;
  hasLegacyCategories: boolean;
  hasEmails: boolean;
  hasSocials: boolean;
  hasOperatingStatus: boolean;
  hasSources: boolean;
  hasBbox: boolean;
}

export const OVERTURE_CATEGORY_MAP: Record<string, readonly string[]> = {
  dental: ['dentist', 'orthodontist', 'dental_clinic', 'oral_surgeon'],
  restaurant: ['restaurant', 'cafe', 'fast_food_restaurant', 'bakery', 'coffee_shop'],
  'real-estate': ['real_estate_agent', 'real_estate_agency', 'property_management'],
  'auto-workshop': ['auto_repair', 'car_repair', 'tire_shop', 'auto_detailing'],
  'textile-manufacturing': [
    'textile',
    'clothing_manufacturer',
    'garment',
    'tailor',
    'apparel',
    'manufacturing',
  ],
};

export interface OvertureSqlQuery {
  sql: string;
  params: Array<string | number>;
}

/**
 * Builds a parameterized DuckDB query over Overture Maps Places Parquet files,
 * supporting both v2.0.0 (`taxonomy`/`basic_category`) and legacy (`categories`) schemas.
 */
export function buildOvertureParquetSql(
  parquetPath: string,
  capabilities: OvertureSchemaCapabilities,
  options: {
    bbox?: BoundingBox;
    categoryCodes?: readonly string[];
    customCategoryTerms?: Record<string, readonly string[]>;
    businessName?: string;
    limit?: number;
    offset?: number;
  } = {},
): OvertureSqlQuery {
  const params: Array<string | number> = [parquetPath];
  const whereClauses: string[] = [];

  if (capabilities.hasOperatingStatus) {
    whereClauses.push(
      "(operating_status IS NULL OR operating_status != 'permanently_closed')",
    );
  }

  if (options.bbox && capabilities.hasBbox) {
    const pMinLon = params.push(options.bbox.minLon);
    const pMaxLon = params.push(options.bbox.maxLon);
    const pMinLat = params.push(options.bbox.minLat);
    const pMaxLat = params.push(options.bbox.maxLat);
    whereClauses.push(
      `(bbox.xmin >= $${pMinLon} AND bbox.xmax <= $${pMaxLon} AND bbox.ymin >= $${pMinLat} AND bbox.ymax <= $${pMaxLat})`,
    );
  }

  if (options.categoryCodes && options.categoryCodes.length > 0) {
    const terms = Array.from(
      new Set(
        options.categoryCodes.flatMap(
          (code) =>
            options.customCategoryTerms?.[code] ??
            OVERTURE_CATEGORY_MAP[code] ?? [code.replace(/-/g, '_')],
        ),
      ),
    );

    if (terms.length > 0) {
      const termConditions: string[] = [];
      for (const term of terms) {
        const pTerm = params.push(`%${term.toLowerCase()}%`);
        if (capabilities.hasTaxonomy) {
          termConditions.push(`LOWER(COALESCE(taxonomy.primary, '')) LIKE $${pTerm}`);
        }
        if (capabilities.hasBasicCategory) {
          termConditions.push(`LOWER(COALESCE(basic_category, '')) LIKE $${pTerm}`);
        }
        if (capabilities.hasLegacyCategories) {
          termConditions.push(`LOWER(COALESCE(categories.primary, '')) LIKE $${pTerm}`);
        }
      }
      if (termConditions.length > 0) {
        whereClauses.push(`(${termConditions.join(' OR ')})`);
      }
    }
  }

  const businessNameNeedle = options.businessName?.trim();
  if (businessNameNeedle) {
    const pName = params.push(`%${businessNameNeedle.toLowerCase()}%`);
    whereClauses.push(`LOWER(COALESCE(names.primary, '')) LIKE $${pName}`);
  }

  const limit = Math.max(1, Math.min(2000, options.limit ?? 200));
  const pLimit = params.push(limit);
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const offsetClause = offset > 0 ? `\n    OFFSET $${params.push(offset)}` : '';

  const categoryExpr = capabilities.hasTaxonomy
    ? 'taxonomy.primary AS category_primary'
    : capabilities.hasLegacyCategories
      ? 'categories.primary AS category_primary'
      : 'NULL AS category_primary';

  const basicCategoryExpr = capabilities.hasBasicCategory
    ? 'basic_category'
    : 'NULL AS basic_category';

  const emailsExpr = capabilities.hasEmails ? 'emails' : 'NULL AS emails';
  const socialsExpr = capabilities.hasSocials ? 'socials' : 'NULL AS socials';
  const sourcesExpr = capabilities.hasSources ? 'sources' : 'NULL AS sources';
  const opStatusExpr = capabilities.hasOperatingStatus
    ? 'operating_status'
    : 'NULL AS operating_status';
  const bboxExpr = capabilities.hasBbox
    ? '(bbox.ymin + bbox.ymax) / 2.0 AS lat, (bbox.xmin + bbox.xmax) / 2.0 AS lon'
    : 'NULL AS lat, NULL AS lon';

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const sql = `
    SELECT
      id,
      names.primary AS primary_name,
      ${categoryExpr},
      ${basicCategoryExpr},
      websites,
      phones,
      ${emailsExpr},
      ${socialsExpr},
      addresses,
      confidence,
      ${opStatusExpr},
      ${sourcesExpr},
      ${bboxExpr}
    FROM read_parquet($1)
    ${whereSql}
    LIMIT $${pLimit}${offsetClause}
  `;

  return { sql, params };
}

interface OvertureSourceItem {
  dataset?: string;
  license?: string;
  licence?: string;
  record_id?: string;
}

interface OvertureAddressItem {
  freeform?: string;
  locality?: string;
  postcode?: string;
  region?: string;
  country?: string;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

/**
 * Extracts per-record licence provenance from Overture `sources` without assuming
 * every row shares the same licence.
 */
export function extractOvertureRecordLicence(sources: unknown): string {
  if (!Array.isArray(sources) || sources.length === 0) {
    return 'CDLA-Permissive-2.0 (source list missing)';
  }

  const licences = new Set<string>();
  const datasets = new Set<string>();

  for (const item of sources as OvertureSourceItem[]) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const explicitLicence = item.license ?? item.licence;
    if (typeof explicitLicence === 'string' && explicitLicence.trim().length > 0) {
      licences.add(explicitLicence.trim());
    }
    if (typeof item.dataset === 'string' && item.dataset.trim().length > 0) {
      const ds = item.dataset.trim();
      datasets.add(ds);
      if (ds.toLowerCase().includes('openstreetmap') && !explicitLicence) {
        licences.add('ODbL-1.0');
      } else if (ds.toLowerCase().includes('foursquare') && !explicitLicence) {
        licences.add('Apache-2.0');
      }
    }
  }

  if (licences.size > 0) {
    const dsLabel = datasets.size > 0 ? ` [${Array.from(datasets).join(', ')}]` : '';
    return `${Array.from(licences).join(' + ')}${dsLabel}`;
  }

  if (datasets.size > 0) {
    return `CDLA-Permissive-2.0 [${Array.from(datasets).join(', ')}]`;
  }

  return 'CDLA-Permissive-2.0';
}

export function inferMyBuddyCategoryFromOverture(
  categoryPrimary: string | null | undefined,
  basicCategory: string | null | undefined,
  fallbackCategoryCode: string,
): string {
  const combined = `${categoryPrimary ?? ''} ${basicCategory ?? ''}`.toLowerCase();
  if (!combined.trim()) {
    return fallbackCategoryCode;
  }

  for (const [myBuddyCat, keywords] of Object.entries(OVERTURE_CATEGORY_MAP)) {
    if (keywords.some((kw) => combined.includes(kw))) {
      return myBuddyCat;
    }
  }
  return fallbackCategoryCode;
}

export function mapOvertureRowToCandidate(
  row: Record<string, unknown>,
  fallbackCategoryCode: string,
): DiscoveryRawCandidate | null {
  const id = typeof row.id === 'string' ? row.id.trim() : '';
  const namesObj =
    row.names && typeof row.names === 'object'
      ? (row.names as { primary?: unknown })
      : null;
  const primaryName =
    typeof row.primary_name === 'string'
      ? row.primary_name.trim()
      : typeof namesObj?.primary === 'string'
        ? namesObj.primary.trim()
        : '';

  if (!id || !primaryName) {
    return null;
  }

  const opStatus =
    typeof row.operating_status === 'string' ? row.operating_status.trim().toLowerCase() : '';
  if (opStatus === 'permanently_closed') {
    return null;
  }

  const taxonomyObj =
    row.taxonomy && typeof row.taxonomy === 'object'
      ? (row.taxonomy as { primary?: unknown })
      : null;
  const legacyCatObj =
    row.categories && typeof row.categories === 'object'
      ? (row.categories as { primary?: unknown })
      : null;

  const categoryPrimary =
    typeof row.category_primary === 'string'
      ? row.category_primary
      : typeof taxonomyObj?.primary === 'string'
        ? taxonomyObj.primary
        : typeof legacyCatObj?.primary === 'string'
          ? legacyCatObj.primary
          : null;

  const basicCategory = typeof row.basic_category === 'string' ? row.basic_category : null;

  const websites = asStringArray(row.websites);
  const phones = asStringArray(row.phones);
  const emails = asStringArray(row.emails);

  const addressesArr = Array.isArray(row.addresses)
    ? (row.addresses as OvertureAddressItem[])
    : [];
  const addr = addressesArr[0];

  const bboxObj =
    row.bbox && typeof row.bbox === 'object'
      ? (row.bbox as { xmin?: unknown; xmax?: unknown; ymin?: unknown; ymax?: unknown })
      : null;

  const lat =
    typeof row.lat === 'number' && Number.isFinite(row.lat)
      ? row.lat
      : bboxObj &&
          typeof bboxObj.ymin === 'number' &&
          typeof bboxObj.ymax === 'number'
        ? (bboxObj.ymin + bboxObj.ymax) / 2
        : null;

  const lon =
    typeof row.lon === 'number' && Number.isFinite(row.lon)
      ? row.lon
      : bboxObj &&
          typeof bboxObj.xmin === 'number' &&
          typeof bboxObj.xmax === 'number'
        ? (bboxObj.xmin + bboxObj.xmax) / 2
        : null;

  const countryCode =
    typeof addr?.country === 'string' && addr.country.trim().length > 0
      ? addr.country.trim().toUpperCase()
      : null;

  return {
    sourceCode: 'overture',
    sourceRef: id,
    recordLicence: extractOvertureRecordLicence(row.sources),
    displayName: primaryName,
    categoryCode: inferMyBuddyCategoryFromOverture(
      categoryPrimary,
      basicCategory,
      fallbackCategoryCode,
    ),
    lat,
    lon,
    address: {
      ...(addr?.freeform ? { freeform: addr.freeform } : {}),
      ...(addr?.locality ? { locality: addr.locality } : {}),
      ...(addr?.region ? { region: addr.region } : {}),
      ...(addr?.postcode ? { postcode: addr.postcode } : {}),
      ...(countryCode ? { countryCode } : {}),
    },
    city: addr?.locality?.trim() || null,
    state: addr?.region?.trim() || null,
    countryCode,
    phoneRaw: phones[0] ?? null,
    websiteRaw: websites[0] ?? null,
    emailRaw: emails[0] ?? null,
    notes: null,
    rawPayload: row,
  };
}
