import { z } from 'zod';
import type { BoundingBox, DiscoveryRawCandidate } from './types';

export interface AreaResolution {
  queryKey: string;
  displayName: string;
  osmRelationId: number | null;
  countryCode: string | null;
  bbox: BoundingBox;
}

const NominatimItemSchema = z
  .object({
    place_id: z.number().optional(),
    osm_type: z.string().optional(),
    osm_id: z.union([z.number(), z.string()]).optional(),
    display_name: z.string().min(1),
    boundingbox: z.tuple([z.string(), z.string(), z.string(), z.string()]),
    address: z
      .object({
        country_code: z.string().optional(),
        city: z.string().optional(),
        town: z.string().optional(),
        state: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export function normalizeAreaQueryKey(location: {
  country: string;
  state?: string;
  city: string;
}): string {
  return [
    location.city.trim().toLowerCase(),
    (location.state ?? '').trim().toLowerCase(),
    location.country.trim().toLowerCase(),
  ]
    .filter((part) => part.length > 0)
    .join('|');
}

export function buildNominatimSearchParams(location: {
  country: string;
  state?: string;
  city: string;
}): URLSearchParams {
  const parts = [location.city.trim(), location.state?.trim() ?? '', location.country.trim()].filter(
    (p) => p.length > 0,
  );
  return new URLSearchParams({
    q: parts.join(', '),
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
  });
}

export function parseManualBoundingBox(input: {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}): BoundingBox {
  if (
    !Number.isFinite(input.minLon) ||
    !Number.isFinite(input.minLat) ||
    !Number.isFinite(input.maxLon) ||
    !Number.isFinite(input.maxLat)
  ) {
    throw new Error('Bounding box coordinates must be finite numbers');
  }
  if (input.minLat < -90 || input.maxLat > 90 || input.minLat >= input.maxLat) {
    throw new Error('Bounding box latitude range is invalid');
  }
  if (input.minLon < -180 || input.maxLon > 180 || input.minLon >= input.maxLon) {
    throw new Error('Bounding box longitude range is invalid');
  }
  return {
    minLon: input.minLon,
    minLat: input.minLat,
    maxLon: input.maxLon,
    maxLat: input.maxLat,
  };
}

export function parseNominatimResponse(
  rawJson: unknown,
  queryKey: string,
): {
  matches: AreaResolution[];
  ambiguous: boolean;
} {
  const arrayResult = z.array(NominatimItemSchema).safeParse(rawJson);
  if (!arrayResult.success) {
    throw new Error('Nominatim returned an unexpected response structure');
  }

  const matches: AreaResolution[] = [];
  for (const item of arrayResult.data) {
    const [southStr, northStr, westStr, eastStr] = item.boundingbox;
    const bbox = parseManualBoundingBox({
      minLat: Number(southStr),
      maxLat: Number(northStr),
      minLon: Number(westStr),
      maxLon: Number(eastStr),
    });

    let osmRelationId: number | null = null;
    if (item.osm_type === 'relation' && item.osm_id !== undefined) {
      const parsedId = Number(item.osm_id);
      if (Number.isInteger(parsedId) && parsedId > 0) {
        osmRelationId = parsedId;
      }
    }

    matches.push({
      queryKey,
      displayName: item.display_name,
      osmRelationId,
      countryCode: item.address?.country_code?.toUpperCase() ?? null,
      bbox,
    });
  }

  // Ambiguous if multiple distinct administrative candidates exist without an exact top relation
  const ambiguous = matches.length > 1;
  return { matches, ambiguous };
}

export function isPointInsideBbox(
  lat: number | null,
  lon: number | null,
  bbox: BoundingBox,
): boolean {
  if (lat === null || lon === null) {
    return false;
  }
  return (
    lon >= bbox.minLon &&
    lon <= bbox.maxLon &&
    lat >= bbox.minLat &&
    lat <= bbox.maxLat
  );
}

export function filterCandidatesByBbox(
  candidates: readonly DiscoveryRawCandidate[],
  bbox: BoundingBox,
): DiscoveryRawCandidate[] {
  return candidates.filter((c) => isPointInsideBbox(c.lat, c.lon, bbox));
}
