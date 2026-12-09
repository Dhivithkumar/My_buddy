import { isLegacyJqueryVersion } from './html-signals';
import {
  SIX_HOURS_MS,
  type ClassificationResult,
  type FetchCheckObservation,
  type HtmlSignals,
  type HttpFailureCategory,
  type OutdatedSignalDetail,
  type OwnershipScoreBreakdown,
  type WebsiteClassification,
  type WebsiteSourceOrigin,
} from './types';

export interface ClassifyWebsiteInput {
  observation: FetchCheckObservation | null;
  signals: HtmlSignals | null;
  ownership: OwnershipScoreBreakdown | null;
  priorAttemptCount: number;
  priorFirstFailureAt: string | null;
  nowIso: string;
  currentYear?: number;
}

const THREE_YEARS_MS = 3 * 365 * 24 * 60 * 60 * 1000;

/**
 * Evaluates the 5 non-PSI outdated website signals specified in Blueprint Section H.
 * (PSI mobile < 40 is explicitly deferred to Phase 4.)
 */
export function evaluateOutdatedSignals(
  observation: FetchCheckObservation,
  signals: HtmlSignals | null,
  nowIso: string,
  currentYear = new Date(nowIso).getUTCFullYear(),
): OutdatedSignalDetail[] {
  const found: OutdatedSignalDetail[] = [];

  if (signals?.copyrightYear && signals.copyrightYear <= currentYear - 3) {
    found.push({
      code: 'old_copyright_year',
      label: `Copyright year ${signals.copyrightYear} (>= 3 years old)`,
      evidenceSummary: signals.copyrightSnippet ?? `Copyright ${signals.copyrightYear}`,
    });
  }

  if (signals && !signals.viewportMeta) {
    found.push({
      code: 'missing_viewport_meta',
      label: 'Missing mobile viewport meta tag',
      evidenceSummary: 'No <meta name="viewport"> present on homepage',
    });
  }

  const tlsInvalid = observation.tls !== null && observation.tls.checked && !observation.tls.valid;
  if (!observation.https || tlsInvalid) {
    found.push({
      code: 'insecure_or_invalid_https',
      label: !observation.https ? 'No HTTPS (plain HTTP only)' : 'Invalid or expired TLS certificate',
      evidenceSummary: !observation.https
        ? `Final URL resolved over HTTP (${observation.finalUrl ?? observation.requestedUrl})`
        : `TLS error: ${observation.tls?.authorizedError ?? 'certificate validation failed'}`,
    });
  }

  if (
    signals &&
    (isLegacyJqueryVersion(signals.legacyJqueryVersion) ||
      signals.hasMarquee ||
      signals.hasFlashEmbed ||
      signals.hasLegacyTableLayout)
  ) {
    const reasons: string[] = [];
    if (isLegacyJqueryVersion(signals.legacyJqueryVersion)) {
      reasons.push(`jQuery ${signals.legacyJqueryVersion}`);
    }
    if (signals.hasMarquee) reasons.push('<marquee>');
    if (signals.hasFlashEmbed) reasons.push('Flash/SWF embed');
    if (signals.hasLegacyTableLayout) reasons.push('legacy nested table layout');

    found.push({
      code: 'legacy_html_or_jquery',
      label: `Legacy frontend technology (${reasons.join(', ')})`,
      evidenceSummary: `Detected: ${reasons.join(', ')}`,
    });
  }

  const lastModRaw = observation.lastModifiedHeader ?? signals?.lastModifiedHeader ?? null;
  if (lastModRaw) {
    const lastModMs = Date.parse(lastModRaw);
    const nowMs = Date.parse(nowIso);
    if (Number.isFinite(lastModMs) && Number.isFinite(nowMs) && nowMs - lastModMs > THREE_YEARS_MS) {
      found.push({
        code: 'stale_last_modified_header',
        label: 'Last-Modified header older than 3 years',
        evidenceSummary: `Last-Modified: ${lastModRaw}`,
      });
    }
  }

  return found;
}

/**
 * Classifies an inspected candidate website into one of the six deterministic Blueprint states.
 */
export function classifyWebsiteCandidate(input: ClassifyWebsiteInput): ClassificationResult {
  const {
    observation,
    signals,
    ownership,
    priorAttemptCount,
    priorFirstFailureAt,
    nowIso,
  } = input;

  const psiDeferredNote = 'PSI outdated check deferred to Phase 4';

  if (ownership?.isDenylisted) {
    return {
      classification: 'INSUFFICIENT_EVIDENCE',
      outdatedSignals: [],
      reason: 'Domain matches directory/social/aggregator denylist (-100); cannot be an official website.',
      nextRecheckAt: null,
      psiDeferredNote,
    };
  }

  if (!observation || !ownership) {
    return {
      classification: 'INSUFFICIENT_EVIDENCE',
      outdatedSignals: [],
      reason: 'Website observation not yet executed.',
      nextRecheckAt: null,
      psiDeferredNote,
    };
  }

  // Handle network / HTTP / TLS failures safely without prematurely declaring inaccessible
  const isReachableSuccess =
    observation.status !== null &&
    observation.status >= 200 &&
    observation.status < 400 &&
    observation.failureCategory === null;

  if (!isReachableSuccess) {
    if (observation.failureCategory === 'local_network_offline') {
      return {
        classification: 'INSUFFICIENT_EVIDENCE',
        outdatedSignals: [],
        reason: 'Local machine appears offline; network failure is not evidence of site inaccessibility.',
        nextRecheckAt: new Date(Date.parse(nowIso) + SIX_HOURS_MS).toISOString(),
        psiDeferredNote,
      };
    }

    if (observation.isTargetFailure) {
      const priorFailureMs = priorFirstFailureAt ? Date.parse(priorFirstFailureAt) : NaN;
      const nowMs = Date.parse(nowIso);
      const elapsedMs = Number.isFinite(priorFailureMs) ? nowMs - priorFailureMs : 0;

      if (priorAttemptCount >= 1 && Number.isFinite(priorFailureMs) && elapsedMs >= SIX_HOURS_MS) {
        return {
          classification: 'WEBSITE_INACCESSIBLE',
          outdatedSignals: [],
          reason: `Target website failed on >= 2 qualifying attempts spaced >= 6 hours apart (${observation.failureCategory}).`,
          nextRecheckAt: null,
          psiDeferredNote,
        };
      }

      return {
        classification: 'INSUFFICIENT_EVIDENCE',
        outdatedSignals: [],
        reason: `Initial target failure (${observation.failureCategory ?? 'error'}); awaiting qualifying recheck >= 6 hours later before marking inaccessible.`,
        nextRecheckAt: new Date(nowMs + SIX_HOURS_MS).toISOString(),
        psiDeferredNote,
      };
    }

    return {
      classification: 'INSUFFICIENT_EVIDENCE',
      outdatedSignals: [],
      reason: observation.errorMessage ?? `Non-qualifying response (${observation.failureCategory ?? 'unknown'}).`,
      nextRecheckAt: null,
      psiDeferredNote,
    };
  }

  if (ownership.isParked) {
    return {
      classification: 'INSUFFICIENT_EVIDENCE',
      outdatedSignals: [],
      reason: 'Website resolves to parked-domain or domain-for-sale markers (-60 penalty).',
      nextRecheckAt: null,
      psiDeferredNote,
    };
  }

  const score = ownership.clampedScore;
  if (score >= 60) {
    const outdatedSignals = evaluateOutdatedSignals(
      observation,
      signals,
      nowIso,
      input.currentYear,
    );
    if (outdatedSignals.length >= 2) {
      return {
        classification: 'WEBSITE_POSSIBLY_OUTDATED',
        outdatedSignals,
        reason: `Confirmed official website (score ${score}/100) with ${outdatedSignals.length} non-PSI outdated signals.`,
        nextRecheckAt: null,
        psiDeferredNote,
      };
    }
    return {
      classification: 'CONFIRMED_OFFICIAL_WEBSITE',
      outdatedSignals,
      reason: `Confirmed official website (score ${score}/100).`,
      nextRecheckAt: null,
      psiDeferredNote,
    };
  }

  if (score >= 25) {
    return {
      classification: 'WEBSITE_FOUND_BUT_UNVERIFIED',
      outdatedSignals: [],
      reason: `Website reachable with partial ownership evidence (score ${score}/100; requires >= 60 to confirm).`,
      nextRecheckAt: null,
      psiDeferredNote,
    };
  }

  return {
    classification: 'INSUFFICIENT_EVIDENCE',
    outdatedSignals: [],
    reason:
      signals?.needsJsRender
        ? `Insufficient static HTML ownership signals (score ${score}/100; page looks JS-rendered with < 200 visible chars).`
        : `Reachable page did not establish ownership (score ${score}/100).`,
    nextRecheckAt: null,
    psiDeferredNote,
  };
}

export interface BusinessWebsiteSummaryInput {
  hasNonDenylistedDiscoveryWebsiteTag: boolean;
  hasLinkedOfficialSiteFromSocial: boolean;
  hasHumanOverrideOfficialUrl: boolean;
  hasHumanMarkedNoWebsite: boolean;
  hasStrongDiscoveryCandidate?: boolean;
  checkedWebsites: ReadonlyArray<{
    classification: WebsiteClassification;
    ownershipScore: number;
    httpStatus?: number | null;
    failureCategory?: HttpFailureCategory | null;
    sourceOrigin?: WebsiteSourceOrigin;
    isStrongCandidate?: boolean;
  }>;
}

/**
 * Computes the overall website status for a business across all checked candidates,
 * enforcing the Blueprint NO_WEBSITE_FOUND preconditions strictly.
 */
export function resolveBusinessOverallWebsiteClass(
  input: BusinessWebsiteSummaryInput,
): WebsiteClassification {
  if (input.hasHumanMarkedNoWebsite) {
    return 'NO_WEBSITE_FOUND';
  }

  const classifications = input.checkedWebsites.map((w) => w.classification);
  if (classifications.includes('CONFIRMED_OFFICIAL_WEBSITE')) {
    return 'CONFIRMED_OFFICIAL_WEBSITE';
  }
  if (classifications.includes('WEBSITE_POSSIBLY_OUTDATED')) {
    return 'WEBSITE_POSSIBLY_OUTDATED';
  }
  if (classifications.includes('WEBSITE_FOUND_BUT_UNVERIFIED')) {
    return 'WEBSITE_FOUND_BUT_UNVERIFIED';
  }
  if (classifications.includes('WEBSITE_INACCESSIBLE')) {
    return 'WEBSITE_INACCESSIBLE';
  }

  const anyCandidateScoreAtLeast25 = input.checkedWebsites.some(
    (w) => w.ownershipScore >= 25,
  );
  const anyWafOrTlsFailure = input.checkedWebsites.some(
    (w) =>
      w.httpStatus === 403 ||
      w.httpStatus === 429 ||
      w.failureCategory === 'http_4xx' ||
      w.failureCategory === 'tls_error',
  );
  const anyStrongCandidateEvidence =
    Boolean(input.hasStrongDiscoveryCandidate) ||
    input.checkedWebsites.some(
      (w) =>
        w.isStrongCandidate === true ||
        w.sourceOrigin === 'ct_log' ||
        w.sourceOrigin === 'discovery_raw' ||
        w.sourceOrigin === 'osm_tag',
    );

  if (
    !input.hasNonDenylistedDiscoveryWebsiteTag &&
    !input.hasLinkedOfficialSiteFromSocial &&
    !input.hasHumanOverrideOfficialUrl &&
    !anyCandidateScoreAtLeast25 &&
    !anyWafOrTlsFailure &&
    !anyStrongCandidateEvidence
  ) {
    return 'NO_WEBSITE_FOUND';
  }

  return 'INSUFFICIENT_EVIDENCE';
}
