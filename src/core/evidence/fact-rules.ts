import { SOURCE_RANK, THIRTY_DAYS_MS, type FactStatus } from '../webintel/types';

export interface ActiveFactSnapshot {
  id: string;
  key: string;
  valueJson: string;
  status: FactStatus;
  sourceRank: number;
}

export type FactResolutionAction =
  | { action: 'insert_new'; flagConflict: boolean }
  | { action: 'no_change' }
  | { action: 'supersede_existing'; supersedeIds: string[]; flagConflict: boolean }
  | { action: 'keep_existing_flag_conflict'; supersedeIds: string[] };

/**
 * Resolves how a new fact candidate interacts with active facts of the same key
 * using the Blueprint Section H Source Hierarchy (1 = highest, 6 = lowest).
 * Never lets AI output overwrite facts; flags equal-rank disagreements for review.
 */
export function resolveFactHierarchy(
  activeFacts: readonly ActiveFactSnapshot[],
  incomingValueJson: string,
  incomingRank: number,
): FactResolutionAction {
  const liveFacts = activeFacts.filter(
    (f) => f.status === 'observed' || f.status === 'verified',
  );

  if (liveFacts.length === 0) {
    return { action: 'insert_new', flagConflict: false };
  }

  // Exact value already stored at equal or higher rank
  const identical = liveFacts.find((f) => f.valueJson === incomingValueJson);
  if (identical && identical.sourceRank <= incomingRank) {
    return { action: 'no_change' };
  }

  const highestExistingRank = Math.min(...liveFacts.map((f) => f.sourceRank));

  // Higher-rank source strictly wins and supersedes lower-rank assertions
  if (incomingRank < highestExistingRank) {
    return {
      action: 'supersede_existing',
      supersedeIds: liveFacts.map((f) => f.id),
      flagConflict: false,
    };
  }

  // Lower-rank source cannot overwrite a higher-rank human or official-site fact
  if (incomingRank > highestExistingRank) {
    return { action: 'no_change' };
  }

  // Equal rank with differing values: human overrides rule silently; others flag conflict
  if (incomingRank === SOURCE_RANK.HUMAN_CONFIRMED) {
    return {
      action: 'supersede_existing',
      supersedeIds: liveFacts.map((f) => f.id),
      flagConflict: false,
    };
  }

  return {
    action: 'supersede_existing',
    supersedeIds: liveFacts.filter((f) => f.valueJson === incomingValueJson).map((f) => f.id),
    flagConflict: true,
  };
}

export function isFactOlderThan30Days(createdAtIso: string, nowIso: string): boolean {
  const createdMs = Date.parse(createdAtIso);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(createdMs) || !Number.isFinite(nowMs)) {
    return false;
  }
  return nowMs - createdMs > THIRTY_DAYS_MS;
}
