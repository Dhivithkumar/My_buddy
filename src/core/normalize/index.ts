import type { DiscoveryRawCandidate, StructuredAddress } from '../discovery/types';
import { normalizeRegistrableDomain } from './domain';
import { encodeGeohash7, validateCoordinates } from './geo';
import { normalizeBusinessName } from './name';
import { normalizePhoneNumber } from './phone';

export interface NormalizedBusinessData {
  displayName: string;
  nameNorm: string;
  categoryCode: string;
  lat: number | null;
  lon: number | null;
  geohash7: string | null;
  address: StructuredAddress;
  city: string | null;
  state: string | null;
  countryCode: string | null;
  primaryPhoneE164: string | null;
  primaryPhoneRaw: string | null;
  registrableDomain: string | null;
  websiteRaw: string | null;
  emailRaw: string | null;
  notes: string | null;
}

export function normalizeRawCandidate(
  candidate: DiscoveryRawCandidate,
  denylistDomains: ReadonlySet<string>,
  fallbackCountryCode?: string | null,
): NormalizedBusinessData {
  const displayName = candidate.displayName.trim();
  const nameNorm = normalizeBusinessName(displayName) || displayName.toLowerCase();

  const coords = validateCoordinates(candidate.lat, candidate.lon);
  const geohash7 = coords ? encodeGeohash7(coords.lat, coords.lon) : null;

  const countryCode =
    candidate.countryCode?.trim().toUpperCase() ||
    candidate.address.countryCode?.trim().toUpperCase() ||
    fallbackCountryCode?.trim().toUpperCase() ||
    null;

  const phone = normalizePhoneNumber(candidate.phoneRaw, countryCode);
  const domain = normalizeRegistrableDomain(candidate.websiteRaw, denylistDomains);

  return {
    displayName,
    nameNorm,
    categoryCode: candidate.categoryCode.trim().toLowerCase(),
    lat: coords?.lat ?? null,
    lon: coords?.lon ?? null,
    geohash7,
    address: candidate.address,
    city: candidate.city?.trim() || candidate.address.locality?.trim() || null,
    state: candidate.state?.trim() || candidate.address.region?.trim() || null,
    countryCode,
    primaryPhoneE164: phone.e164,
    primaryPhoneRaw: phone.raw,
    registrableDomain: domain.registrableDomain,
    websiteRaw: candidate.websiteRaw?.trim() || null,
    emailRaw: candidate.emailRaw?.trim() || null,
    notes: candidate.notes?.trim() || null,
  };
}

export * from './domain';
export * from './geo';
export * from './name';
export * from './phone';
