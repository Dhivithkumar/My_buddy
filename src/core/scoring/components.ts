import { isContactSendable } from '../contacts/verify-rules';
import { haversineMeters } from '../normalize/geo';
import type {
  LeadScoreInput,
  ScoreComponentBreakdown,
  ScoringTargetAreaBbox,
} from './types';
import type { ScoringWeightsConfig } from './weights';

const PRIMARY_SOURCE_CODES = new Set([
  'osm_overpass',
  'overture',
  'foursquare_os',
  'wikidata',
  'manual',
  'website',
]);

const NEIGHBOURING_RADIUS_METERS = 25_000;

export function hasValidAddressData(addressJson: string, city: string | null): boolean {
  let hasField = false;
  try {
    const parsed = JSON.parse(addressJson) as Record<string, unknown>;
    hasField = ['street', 'locality', 'postcode', 'postalCode', 'freeform', 'line1'].some(
      (k) => typeof parsed[k] === 'string' && parsed[k].trim().length > 0,
    );
  } catch {
    hasField = false;
  }
  return hasField || Boolean(city && city.trim().length > 0);
}

export function scoreServiceFit(
  input: LeadScoreInput,
  weights: ScoringWeightsConfig,
): ScoreComponentBreakdown {
  const weight = weights.serviceFit;
  const campaignServiceSet =
    input.campaignServiceIds && input.campaignServiceIds.length > 0
      ? new Set(input.campaignServiceIds)
      : null;

  const eligible = input.opportunities.filter(
    (opp) =>
      !campaignServiceSet || opp.serviceId === null || campaignServiceSet.has(opp.serviceId),
  );

  if (eligible.length === 0) {
    return {
      key: 'service_fit',
      label: 'Service Fit',
      normalizedValue: 0,
      weight,
      contribution: 0,
      reason: 'No matching playbook opportunity found for active campaign services.',
      supportingRef: null,
      missingInfo: ['Run or update playbook matching after collecting business facts'],
    };
  }

  const confValue: Record<'high' | 'med' | 'low', number> = {
    high: 1.0,
    med: 0.6,
    low: 0.2,
  };

  let best = eligible[0]!;
  for (const opp of eligible) {
    if (confValue[opp.confidence] > confValue[best.confidence]) {
      best = opp;
    }
  }

  const norm = confValue[best.confidence];
  return {
    key: 'service_fit',
    label: 'Service Fit',
    normalizedValue: norm,
    weight,
    contribution: norm * weight,
    reason: `Best opportunity "${best.title}" (${best.code}) has ${best.confidence} confidence (${best.inferred ? 'category-inferred' : 'evidence-backed'}).`,
    supportingRef: best.id,
    missingInfo: best.inferred
      ? ['Collect observed website facts to upgrade category-inferred opportunity']
      : [],
  };
}

export function scoreWebsiteOpportunity(
  input: LeadScoreInput,
  weights: ScoringWeightsConfig,
): ScoreComponentBreakdown {
  const weight = weights.websiteOpportunity;
  const cls = input.business.websiteClassification;

  let norm = 0;
  let reason = '';
  const missingInfo: string[] = [];

  switch (cls) {
    case 'NO_WEBSITE_FOUND':
      norm = 1.0;
      reason = 'No website found in checked sources (highest web-creation opportunity).';
      break;
    case 'WEBSITE_POSSIBLY_OUTDATED':
      norm = 0.9;
      reason = 'Confirmed official website exhibits >= 2 outdated technical signals.';
      break;
    case 'WEBSITE_INACCESSIBLE':
      norm = 0.7;
      reason = 'Known candidate website remained inaccessible across >= 2 attempts >= 6h apart.';
      break;
    case 'WEBSITE_FOUND_BUT_UNVERIFIED':
      norm = 0.4;
      reason = 'Reachable website found with partial ownership score (25-59); needs confirmation.';
      missingInfo.push('Website ownership not confirmed');
      break;
    case 'CONFIRMED_OFFICIAL_WEBSITE':
      norm = 0.2;
      reason = 'Confirmed official website with modern baseline signals.';
      break;
    case 'INSUFFICIENT_EVIDENCE':
      norm = weights.insufficientEvidenceNormalizedValue;
      reason =
        'Website classification is INSUFFICIENT_EVIDENCE; scored 0.0 under approved policy until resolved.';
      missingInfo.push('Resolve website evidence or run 6h recheck');
      break;
    default:
      norm = 0.0;
      reason = 'Website intelligence has not been run for this business yet.';
      missingInfo.push('Run website intelligence check');
      break;
  }

  return {
    key: 'website_opportunity',
    label: 'Website Opportunity',
    normalizedValue: norm,
    weight,
    contribution: norm * weight,
    reason,
    supportingRef: cls ?? null,
    missingInfo,
  };
}

export function scoreContactQuality(
  input: LeadScoreInput,
  weights: ScoringWeightsConfig,
): ScoreComponentBreakdown {
  const weight = weights.contactQuality;
  const usable = input.contacts.filter(
    (c) => !c.suppressed && c.verificationLevel !== 'invalid',
  );

  const sendableEmail = usable.find(
    (c) =>
      c.type === 'email' &&
      isContactSendable(c.verificationLevel, Boolean(c.sourceEvidenceId)),
  );
  if (sendableEmail) {
    return {
      key: 'contact_quality',
      label: 'Contact Quality',
      normalizedValue: 1.0,
      weight,
      contribution: 1.0 * weight,
      reason: `Verified/sendable email (${sendableEmail.valueNorm}, level: ${sendableEmail.verificationLevel}).`,
      supportingRef: sendableEmail.id,
      missingInfo: [],
    };
  }

  const usablePhone = usable.find(
    (c) => c.type === 'phone' || c.type === 'whatsapp',
  );
  if (usablePhone) {
    return {
      key: 'contact_quality',
      label: 'Contact Quality',
      normalizedValue: 0.6,
      weight,
      contribution: 0.6 * weight,
      reason: `Usable phone/WhatsApp contact (${usablePhone.valueNorm}); no sendable verified email found.`,
      supportingRef: usablePhone.id,
      missingInfo: ['Sendable official email not found'],
    };
  }

  const usableSocial = usable.find((c) => c.type === 'social');
  if (usableSocial) {
    return {
      key: 'contact_quality',
      label: 'Contact Quality',
      normalizedValue: 0.3,
      weight,
      contribution: 0.3 * weight,
      reason: `Social profile available only (${usableSocial.valueNorm}); no email or phone found.`,
      supportingRef: usableSocial.id,
      missingInfo: ['Direct phone or verified email missing'],
    };
  }

  return {
    key: 'contact_quality',
    label: 'Contact Quality',
    normalizedValue: 0,
    weight,
    contribution: 0,
    reason: 'No usable contact available (unverified/suppressed/invalid contacts excluded).',
    supportingRef: null,
    missingInfo: ['Verified email, phone, or social contact missing'],
  };
}

export function scoreResearchCompleteness(
  input: LeadScoreInput,
  contactQualityResult: ScoreComponentBreakdown,
  weights: ScoringWeightsConfig,
): ScoreComponentBreakdown {
  const weight = weights.researchCompleteness;
  const cls = input.business.websiteClassification;
  const knownWebsite =
    cls !== null && cls !== 'INSUFFICIENT_EVIDENCE' && input.business.websiteHasCheckedFact;
  const knownContact = contactQualityResult.normalizedValue > 0;
  const knownCategory = Boolean(
    input.business.categoryCode &&
      input.business.categoryCode.trim().length > 0 &&
      input.business.categoryIsActive,
  );
  const knownAddress = hasValidAddressData(input.business.addressJson, input.business.city);

  const knownFields: string[] = [];
  const missingFields: string[] = [];

  if (knownWebsite) knownFields.push('website_classification');
  else missingFields.push('website_classification');

  if (knownContact) knownFields.push('usable_contact');
  else missingFields.push('usable_contact');

  if (knownCategory) knownFields.push('business_category');
  else missingFields.push('business_category');

  if (knownAddress) knownFields.push('business_address');
  else missingFields.push('business_address');

  const norm = knownFields.length / 4;
  return {
    key: 'research_completeness',
    label: 'Research Completeness',
    normalizedValue: norm,
    weight,
    contribution: norm * weight,
    reason: `${knownFields.length}/4 key facts known (${knownFields.join(', ') || 'none'}).`,
    supportingRef: `${knownFields.length}/4`,
    missingInfo: missingFields.map((f) => `Missing ${f.replace(/_/g, ' ')}`),
  };
}

export function scoreLegitimacy(
  input: LeadScoreInput,
  weights: ScoringWeightsConfig,
): ScoreComponentBreakdown {
  const weight = weights.legitimacy;
  const hasAddress = hasValidAddressData(input.business.addressJson, input.business.city);
  const hasUsablePhone = input.contacts.some(
    (c) =>
      (c.type === 'phone' || c.type === 'whatsapp') &&
      !c.suppressed &&
      c.verificationLevel !== 'invalid',
  );
  const hasCategory = Boolean(
    input.business.categoryCode &&
      input.business.categoryCode.trim().length > 0 &&
      input.business.categoryIsActive,
  );
  const matchingPrimarySources = input.business.primarySourceCodes.filter((code) =>
    PRIMARY_SOURCE_CODES.has(code),
  );
  const hasPrimarySource = matchingPrimarySources.length > 0;

  const missingInfo: string[] = [];
  if (!hasAddress) missingInfo.push('Address required for legitimacy check');
  if (!hasUsablePhone) missingInfo.push('Valid non-suppressed phone required');
  if (!hasCategory) missingInfo.push('Active business category required');
  if (!hasPrimarySource) missingInfo.push('Primary source record (OSM/Overture/Foursquare/manual) required');

  const qualified = hasAddress && hasUsablePhone && hasCategory && hasPrimarySource;
  return {
    key: 'legitimacy',
    label: 'Legitimacy',
    normalizedValue: qualified ? 1.0 : 0.0,
    weight,
    contribution: qualified ? 1.0 * weight : 0.0,
    reason: qualified
      ? `Address, phone, and category corroborated by primary source (${[...new Set(matchingPrimarySources)].join(', ')}).`
      : `Failed legitimacy gate: ${missingInfo.join('; ')}.`,
    supportingRef: qualified ? matchingPrimarySources[0] ?? null : null,
    missingInfo,
  };
}

function distanceMetersToBoundingBox(
  lat: number,
  lon: number,
  bbox: ScoringTargetAreaBbox,
): number {
  const clampedLat = Math.max(bbox.minLat, Math.min(bbox.maxLat, lat));
  const clampedLon = Math.max(bbox.minLon, Math.min(bbox.maxLon, lon));
  return haversineMeters(lat, lon, clampedLat, clampedLon);
}

export function scoreGeographicFit(
  input: LeadScoreInput,
  weights: ScoringWeightsConfig,
): ScoreComponentBreakdown {
  const weight = weights.geographicFit;
  const { lat, lon } = input.business;

  if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return {
      key: 'geographic_fit',
      label: 'Geographic Fit',
      normalizedValue: 0,
      weight,
      contribution: 0,
      reason: 'Business coordinates are unknown; unknown coordinates never score as inside target area.',
      supportingRef: null,
      missingInfo: ['Geocode / coordinate pair missing'],
    };
  }

  if (input.targetAreas.length === 0) {
    return {
      key: 'geographic_fit',
      label: 'Geographic Fit',
      normalizedValue: 0,
      weight,
      contribution: 0,
      reason: 'Campaign target area bounding boxes have not been resolved yet.',
      supportingRef: null,
      missingInfo: ['Resolve campaign area bounds in Area Cache'],
    };
  }

  let closestDist = Number.POSITIVE_INFINITY;
  let closestArea: ScoringTargetAreaBbox | null = null;

  for (const area of input.targetAreas) {
    const inside =
      lat >= area.minLat &&
      lat <= area.maxLat &&
      lon >= area.minLon &&
      lon <= area.maxLon;
    if (inside) {
      return {
        key: 'geographic_fit',
        label: 'Geographic Fit',
        normalizedValue: 1.0,
        weight,
        contribution: 1.0 * weight,
        reason: `Coordinates (${lat.toFixed(4)}, ${lon.toFixed(4)}) lie inside campaign target area "${area.displayName}".`,
        supportingRef: area.queryKey,
        missingInfo: [],
      };
    }

    const dist = distanceMetersToBoundingBox(lat, lon, area);
    if (dist < closestDist) {
      closestDist = dist;
      closestArea = area;
    }
  }

  if (closestArea && closestDist <= NEIGHBOURING_RADIUS_METERS) {
    return {
      key: 'geographic_fit',
      label: 'Geographic Fit',
      normalizedValue: 0.5,
      weight,
      contribution: 0.5 * weight,
      reason: `Coordinates are ${(closestDist / 1000).toFixed(1)} km outside "${closestArea.displayName}" (within 25 km neighbouring radius).`,
      supportingRef: closestArea.queryKey,
      missingInfo: [],
    };
  }

  return {
    key: 'geographic_fit',
    label: 'Geographic Fit',
    normalizedValue: 0,
    weight,
    contribution: 0,
    reason: closestArea
      ? `Coordinates are ${(closestDist / 1000).toFixed(1)} km from nearest target "${closestArea.displayName}" (outside target and neighbouring radius).`
      : 'Coordinates lie outside all campaign target areas.',
    supportingRef: closestArea?.queryKey ?? null,
    missingInfo: [],
  };
}
