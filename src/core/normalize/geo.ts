const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

const EARTH_RADIUS_METERS = 6_371_000;

export interface Coordinates {
  lat: number;
  lon: number;
}

export function validateCoordinates(
  lat: number | null | undefined,
  lon: number | null | undefined,
): Coordinates | null {
  if (
    typeof lat !== 'number' ||
    typeof lon !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon)
  ) {
    return null;
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return null;
  }
  return { lat, lon };
}

export function encodeGeohash(lat: number, lon: number, precision = 7): string {
  let idx = 0;
  let bit = 0;
  let evenBit = true;
  let geohash = '';

  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;

  while (geohash.length < precision) {
    if (evenBit) {
      const mid = (lonMin + lonMax) / 2;
      if (lon >= mid) {
        idx = idx * 2 + 1;
        lonMin = mid;
      } else {
        idx = idx * 2;
        lonMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        idx = idx * 2 + 1;
        latMin = mid;
      } else {
        idx = idx * 2;
        latMax = mid;
      }
    }
    evenBit = !evenBit;

    if (++bit === 5) {
      geohash += BASE32.charAt(idx);
      bit = 0;
      idx = 0;
    }
  }

  return geohash;
}

export function encodeGeohash7(lat: number, lon: number): string {
  return encodeGeohash(lat, lon, 7);
}

function decodeGeohashBounds(geohash: string): {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
} {
  let evenBit = true;
  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;

  for (const ch of geohash) {
    const cd = BASE32.indexOf(ch);
    if (cd === -1) {
      throw new Error(`Invalid geohash character: ${ch}`);
    }
    for (let n = 4; n >= 0; n--) {
      const bitN = (cd >> n) & 1;
      if (evenBit) {
        const mid = (lonMin + lonMax) / 2;
        if (bitN === 1) lonMin = mid;
        else lonMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (bitN === 1) latMin = mid;
        else latMax = mid;
      }
      evenBit = !evenBit;
    }
  }

  return { latMin, latMax, lonMin, lonMax };
}

/**
 * Returns the target geohash plus its 8 immediate neighbor cells for boundary-safe lookups.
 */
export function getGeohashNeighbors(geohash: string): string[] {
  if (!geohash) {
    return [];
  }
  const { latMin, latMax, lonMin, lonMax } = decodeGeohashBounds(geohash);
  const centerLat = (latMin + latMax) / 2;
  const centerLon = (lonMin + lonMax) / 2;
  const dLat = latMax - latMin;
  const dLon = lonMax - lonMin;
  const precision = geohash.length;

  const cells = new Set<string>([geohash]);
  for (let latStep = -1; latStep <= 1; latStep++) {
    for (let lonStep = -1; lonStep <= 1; lonStep++) {
      const nLat = Math.max(-89.999999, Math.min(89.999999, centerLat + latStep * dLat));
      let nLon = centerLon + lonStep * dLon;
      if (nLon > 180) nLon -= 360;
      if (nLon < -180) nLon += 360;
      cells.add(encodeGeohash(nLat, nLon, precision));
    }
  }

  return Array.from(cells);
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}
