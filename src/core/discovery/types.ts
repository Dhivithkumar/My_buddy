export type DiscoverySourceCode =
  | 'overture'
  | 'foursquare_os'
  | 'osm_overpass'
  | 'wikidata'
  | 'csv_import'
  | 'url_list'
  | 'manual';

export interface BoundingBox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

export interface StructuredAddress {
  freeform?: string;
  street?: string;
  locality?: string;
  region?: string;
  postcode?: string;
  countryCode?: string;
}

export interface DiscoveryRawCandidate {
  sourceCode: DiscoverySourceCode;
  sourceRef: string;
  recordLicence: string | null;
  displayName: string;
  categoryCode: string;
  lat: number | null;
  lon: number | null;
  address: StructuredAddress;
  city: string | null;
  state: string | null;
  countryCode: string | null;
  phoneRaw: string | null;
  websiteRaw: string | null;
  emailRaw: string | null;
  notes: string | null;
  rawPayload: unknown;
}

export function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeJsonValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}
