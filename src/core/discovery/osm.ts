import { z } from 'zod';
import type { BoundingBox, DiscoveryRawCandidate } from './types';

const OverpassElementSchema = z
  .object({
    type: z.enum(['node', 'way', 'relation']),
    id: z.number().int().positive(),
    lat: z.number().optional(),
    lon: z.number().optional(),
    center: z
      .object({
        lat: z.number(),
        lon: z.number(),
      })
      .optional(),
    tags: z.record(z.string(), z.string()).optional(),
  })
  .passthrough();

const OverpassResponseSchema = z
  .object({
    elements: z.array(OverpassElementSchema),
  })
  .passthrough();

function buildTagFilterClause(tagExpression: string): string {
  const trimmed = tagExpression.trim();
  const eqIdx = trimmed.indexOf('=');
  if (eqIdx <= 0) {
    throw new Error(`Invalid OSM tag expression: "${tagExpression}"`);
  }
  const key = trimmed.slice(0, eqIdx).trim();
  const val = trimmed.slice(eqIdx + 1).trim();
  if (!/^[a-zA-Z0-9_:.-]+$/.test(key)) {
    throw new Error(`Unsafe OSM tag key: "${key}"`);
  }
  if (val === '*') {
    return `["${key}"]`;
  }
  if (!/^[a-zA-Z0-9_|.:-]+$/.test(val)) {
    throw new Error(`Unsafe OSM tag value: "${val}"`);
  }
  if (val.includes('|')) {
    return `["${key}"~"^(${val})$"]`;
  }
  return `["${key}"="${val}"]`;
}

export interface BuildOverpassQueryOptions {
  businessName?: string;
}

function escapeOverpassRegex(input: string): string {
  return input
    .trim()
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[.*+?^${}()|[\]]/g, '\\$&');
}

/**
 * Builds an Overpass QL query using the Blueprint v2 pattern:
 * `[out:json][timeout:60]; ... out tags center;`
 */
export function buildOverpassQuery(
  area: { osmRelationId?: number | null; bbox: BoundingBox },
  osmTags: readonly string[],
  options?: BuildOverpassQueryOptions,
): string {
  const businessName = options?.businessName?.trim();
  if (osmTags.length === 0 && !businessName) {
    throw new Error('At least one OSM tag mapping is required for Overpass query');
  }

  const useArea =
    typeof area.osmRelationId === 'number' &&
    Number.isInteger(area.osmRelationId) &&
    area.osmRelationId > 0;

  const areaFilter = useArea
    ? `(area.searchArea)`
    : `(${area.bbox.minLat},${area.bbox.minLon},${area.bbox.maxLat},${area.bbox.maxLon})`;

  const lines: string[] = ['[out:json][timeout:60];'];
  if (useArea && area.osmRelationId) {
    lines.push(`area(${3600000000 + area.osmRelationId})->.searchArea;`);
  }
  lines.push('(');

  if (businessName) {
    const escapedName = escapeOverpassRegex(businessName);
    const nameClauses = [`["name"~"${escapedName}",i]`, `["brand"~"${escapedName}",i]`];
    if (osmTags.length === 0) {
      for (const nameClause of nameClauses) {
        lines.push(`  node${nameClause}${areaFilter};`);
        lines.push(`  way${nameClause}${areaFilter};`);
        lines.push(`  relation${nameClause}${areaFilter};`);
      }
    } else {
      for (const tagExpr of osmTags) {
        const clause = buildTagFilterClause(tagExpr);
        for (const nameClause of nameClauses) {
          lines.push(`  node${clause}${nameClause}${areaFilter};`);
          lines.push(`  way${clause}${nameClause}${areaFilter};`);
          lines.push(`  relation${clause}${nameClause}${areaFilter};`);
        }
      }
    }
  } else {
    for (const tagExpr of osmTags) {
      const clause = buildTagFilterClause(tagExpr);
      lines.push(`  node${clause}${areaFilter};`);
      lines.push(`  way${clause}${areaFilter};`);
      lines.push(`  relation${clause}${areaFilter};`);
    }
  }

  lines.push(');');
  lines.push('out tags center;');
  return lines.join('\n');
}

function firstNonEmpty(...values: Array<string | undefined>): string | null {
  for (const value of values) {
    if (value && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

/**
 * Parses an Overpass API JSON response into internal DiscoveryRawCandidate items
 * while preserving raw tags, OSM element identities, coordinates, and ODbL licence.
 */
export function parseOverpassResponse(
  rawJson: unknown,
  categoryCode: string,
  fallbackCountryCode: string | null = null,
): {
  candidates: DiscoveryRawCandidate[];
  skipped: number;
} {
  const parsed = OverpassResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new Error('Overpass returned an invalid JSON payload');
  }

  const candidates: DiscoveryRawCandidate[] = [];
  let skipped = 0;

  for (const el of parsed.data.elements) {
    const tags = el.tags ?? {};
    const displayName = firstNonEmpty(tags.name, tags['name:en'], tags.brand);
    if (!displayName) {
      skipped += 1;
      continue;
    }

    const lat = el.lat ?? el.center?.lat ?? null;
    const lon = el.lon ?? el.center?.lon ?? null;

    const street = [tags['addr:housenumber'], tags['addr:street']]
      .filter((p) => p && p.trim().length > 0)
      .join(' ')
      .trim();

    const locality = firstNonEmpty(
      tags['addr:city'],
      tags['addr:town'],
      tags['addr:suburb'],
      tags['addr:district'],
    );
    const region = firstNonEmpty(tags['addr:state'], tags['addr:province']);
    const postcode = firstNonEmpty(tags['addr:postcode']);
    const countryCode =
      firstNonEmpty(tags['addr:country'])?.toUpperCase() ?? fallbackCountryCode;

    const freeform =
      firstNonEmpty(tags['addr:full']) ??
      ([street, locality, region, postcode].filter(Boolean).join(', ') || undefined);

    candidates.push({
      sourceCode: 'osm_overpass',
      sourceRef: `${el.type}/${el.id}`,
      recordLicence: 'ODbL-1.0',
      displayName,
      categoryCode,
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
      phoneRaw: firstNonEmpty(tags['contact:phone'], tags.phone, tags['contact:mobile']),
      websiteRaw: firstNonEmpty(tags['contact:website'], tags.website, tags.url),
      emailRaw: firstNonEmpty(tags['contact:email'], tags.email),
      notes: null,
      rawPayload: el,
    });
  }

  return { candidates, skipped };
}
