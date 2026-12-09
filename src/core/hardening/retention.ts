import type { SharedCrmStage } from '../crm/types';

export const RETENTION_PERIOD_DAYS = 365;
export const RETENTION_PERIOD_MS = RETENTION_PERIOD_DAYS * 24 * 60 * 60 * 1000;
export const RETENTION_REDACTED_NAME = '[REDACTED_BY_RETENTION]';

const PROTECTED_ACTIVE_STAGES: ReadonlySet<string> = new Set<SharedCrmStage>([
  'Qualified',
  'Drafted',
  'Sent',
  'Replied',
  'Meeting',
  'Won',
]);

export interface RetentionCandidateInput {
  businessId: string;
  displayName: string;
  status: string;
  hasQualifiedOrHigherHistory: boolean;
  hasPendingScheduledSend: boolean;
  lastTouchedAt: string;
  lostAt: string | null;
  piiScrubbedAt: string | null;
}

export interface RetentionEvaluation {
  eligible: boolean;
  category: 'lost_12m' | 'not_qualified_12m' | 'ineligible';
  cutoffDateUsed: string | null;
}

/**
 * Authoritative 12-month data retention predicate:
 * - Strictly targets 'Lost' prospects >= 12 months past loss/activity AND never-qualified
 *   'Discovered' prospects >= 12 months past last evaluation.
 * - Never selects active prospects (Qualified, Drafted, Sent, Replied, Meeting, Won),
 *   pending scheduled sends, or already-scrubbed rows.
 */
export function evaluateTwelveMonthRetentionEligibility(
  candidate: RetentionCandidateInput,
  nowIso: string,
): RetentionEvaluation {
  if (candidate.piiScrubbedAt) {
    return { eligible: false, category: 'ineligible', cutoffDateUsed: null };
  }
  if (candidate.hasPendingScheduledSend) {
    return { eligible: false, category: 'ineligible', cutoffDateUsed: null };
  }

  const normalizedStage = candidate.status.trim();
  if (PROTECTED_ACTIVE_STAGES.has(normalizedStage)) {
    return { eligible: false, category: 'ineligible', cutoffDateUsed: null };
  }

  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) {
    throw new Error('Invalid reference timestamp for retention check.');
  }

  if (normalizedStage.toLowerCase() === 'lost') {
    const refIso = candidate.lostAt ?? candidate.lastTouchedAt;
    const refMs = Date.parse(refIso);
    if (Number.isFinite(refMs) && nowMs - refMs >= RETENTION_PERIOD_MS) {
      return { eligible: true, category: 'lost_12m', cutoffDateUsed: refIso };
    }
    return { eligible: false, category: 'ineligible', cutoffDateUsed: null };
  }

  // Only never-qualified 'Discovered' prospects qualify under 'Not-qualified' 12-month rule
  if (normalizedStage.toLowerCase() === 'discovered' && !candidate.hasQualifiedOrHigherHistory) {
    const refMs = Date.parse(candidate.lastTouchedAt);
    if (Number.isFinite(refMs) && nowMs - refMs >= RETENTION_PERIOD_MS) {
      return {
        eligible: true,
        category: 'not_qualified_12m',
        cutoffDateUsed: candidate.lastTouchedAt,
      };
    }
  }

  return { eligible: false, category: 'ineligible', cutoffDateUsed: null };
}
