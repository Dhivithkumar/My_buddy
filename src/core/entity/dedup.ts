import { haversineMeters } from '../normalize/geo';
import type { NormalizedBusinessData } from '../normalize/index';
import { jaroWinklerSimilarity } from './jaro-winkler';

export interface ExistingBusinessCandidate {
  id: string;
  displayName: string;
  nameNorm: string;
  lat: number | null;
  lon: number | null;
  geohash7: string | null;
  primaryPhoneE164: string | null;
  registrableDomain: string | null;
  mergedIntoId: string | null;
}

export type DedupDecision =
  | {
      action: 'link_existing';
      businessId: string;
      matchMethod:
        | 'same_source_id'
        | 'same_phone_e164'
        | 'same_registrable_domain'
        | 'name_and_location';
      confidence: number;
    }
  | {
      action: 'review_candidate';
      existingBusinessId: string;
      matchMethod: 'phone_name_mismatch' | 'name_and_location_review';
      similarityScore: number;
      distanceMeters: number | null;
      confidence: number;
    }
  | {
      action: 'create_new';
      matchMethod: 'new_entity';
      confidence: number;
    };

export interface DedupLookupInputs {
  sameSourceBusinessId: string | null;
  phoneMatches: readonly ExistingBusinessCandidate[];
  domainMatches: readonly ExistingBusinessCandidate[];
  geoNeighborMatches: readonly ExistingBusinessCandidate[];
}

/**
 * Evaluates the Blueprint v2 ordered 5-rule deduplication strategy and stops
 * at the first confident match.
 */
export function evaluateDedupMatch(
  candidate: NormalizedBusinessData,
  lookups: DedupLookupInputs,
): DedupDecision {
  // Rule 1: Same source identifier from the same source
  if (lookups.sameSourceBusinessId) {
    return {
      action: 'link_existing',
      businessId: lookups.sameSourceBusinessId,
      matchMethod: 'same_source_id',
      confidence: 1.0,
    };
  }

  // Rule 2: Same normalized E.164 phone (review if name similarity < 0.6)
  if (candidate.primaryPhoneE164) {
    const activePhoneMatches = lookups.phoneMatches.filter(
      (b) => b.mergedIntoId === null && b.primaryPhoneE164 === candidate.primaryPhoneE164,
    );
    let lowestMismatch: {
      id: string;
      sim: number;
      dist: number | null;
    } | null = null;

    for (const existing of activePhoneMatches) {
      const sim = jaroWinklerSimilarity(candidate.nameNorm, existing.nameNorm);
      if (sim >= 0.6) {
        return {
          action: 'link_existing',
          businessId: existing.id,
          matchMethod: 'same_phone_e164',
          confidence: 0.95,
        };
      }
      const dist =
        candidate.lat !== null &&
        candidate.lon !== null &&
        existing.lat !== null &&
        existing.lon !== null
          ? haversineMeters(candidate.lat, candidate.lon, existing.lat, existing.lon)
          : null;
      if (!lowestMismatch || sim > lowestMismatch.sim) {
        lowestMismatch = { id: existing.id, sim, dist };
      }
    }

    if (lowestMismatch) {
      return {
        action: 'review_candidate',
        existingBusinessId: lowestMismatch.id,
        matchMethod: 'phone_name_mismatch',
        similarityScore: lowestMismatch.sim,
        distanceMeters: lowestMismatch.dist,
        confidence: lowestMismatch.sim,
      };
    }
  }

  // Rule 3: Same non-denylisted registrable domain
  if (candidate.registrableDomain) {
    const activeDomainMatch = lookups.domainMatches.find(
      (b) => b.mergedIntoId === null && b.registrableDomain === candidate.registrableDomain,
    );
    if (activeDomainMatch) {
      return {
        action: 'link_existing',
        businessId: activeDomainMatch.id,
        matchMethod: 'same_registrable_domain',
        confidence: 0.92,
      };
    }
  }

  // Rule 4: Name + location (geohash7 neighbors + <= 150m + Jaro-Winkler)
  if (candidate.lat !== null && candidate.lon !== null) {
    let bestAutoMatch: { id: string; sim: number } | null = null;
    let bestReviewMatch: { id: string; sim: number; dist: number } | null = null;

    for (const existing of lookups.geoNeighborMatches) {
      if (existing.mergedIntoId !== null || existing.lat === null || existing.lon === null) {
        continue;
      }
      const dist = haversineMeters(candidate.lat, candidate.lon, existing.lat, existing.lon);
      if (dist > 150) {
        continue;
      }
      const sim = jaroWinklerSimilarity(candidate.nameNorm, existing.nameNorm);
      if (sim >= 0.88) {
        if (!bestAutoMatch || sim > bestAutoMatch.sim) {
          bestAutoMatch = { id: existing.id, sim };
        }
      } else if (sim >= 0.75) {
        if (!bestReviewMatch || sim > bestReviewMatch.sim) {
          bestReviewMatch = { id: existing.id, sim, dist };
        }
      }
    }

    if (bestAutoMatch) {
      return {
        action: 'link_existing',
        businessId: bestAutoMatch.id,
        matchMethod: 'name_and_location',
        confidence: bestAutoMatch.sim,
      };
    }

    if (bestReviewMatch) {
      return {
        action: 'review_candidate',
        existingBusinessId: bestReviewMatch.id,
        matchMethod: 'name_and_location_review',
        similarityScore: bestReviewMatch.sim,
        distanceMeters: bestReviewMatch.dist,
        confidence: bestReviewMatch.sim,
      };
    }
  }

  // Rule 5: Otherwise create new business
  return {
    action: 'create_new',
    matchMethod: 'new_entity',
    confidence: 1.0,
  };
}
