import { ALL_CRM_STAGES, type CrmStageTransitionSource, type SharedCrmStage } from './types';

const STAGE_LOOKUP = new Map<string, SharedCrmStage>(
  ALL_CRM_STAGES.map((stage) => [stage.toLowerCase(), stage]),
);

const PERMITTED_TRANSITIONS: Record<SharedCrmStage, readonly SharedCrmStage[]> = {
  Discovered: ['Qualified', 'Drafted', 'Lost'],
  Qualified: ['Discovered', 'Drafted', 'Lost'],
  Drafted: ['Qualified', 'Sent', 'Lost'],
  Sent: ['Replied', 'Meeting', 'Lost'],
  Replied: ['Meeting', 'Won', 'Lost'],
  Meeting: ['Replied', 'Won', 'Lost'],
  Won: ['Lost'],
  Lost: ['Discovered', 'Qualified', 'Drafted', 'Sent', 'Replied', 'Meeting'],
};

const SYSTEM_ALLOWED_DESTINATIONS: Record<CrmStageTransitionSource, readonly SharedCrmStage[]> = {
  user_manual: ['Discovered', 'Qualified', 'Drafted', 'Sent', 'Replied', 'Meeting', 'Won', 'Lost'],
  system_draft: ['Drafted'],
  system_gmail_send: ['Sent'],
  system_reopen: ['Discovered', 'Qualified', 'Drafted', 'Sent', 'Replied', 'Meeting'],
  system_reply_log: ['Replied'],
  migration_backfill: ['Sent'],
};

export function normalizeCrmStage(rawStatus: string | null | undefined): SharedCrmStage {
  const clean = (rawStatus ?? '').trim().toLowerCase();
  return STAGE_LOOKUP.get(clean) ?? 'Discovered';
}

export function getPermittedNextStages(currentStage: SharedCrmStage): readonly SharedCrmStage[] {
  return PERMITTED_TRANSITIONS[currentStage];
}

export interface ValidateStageTransitionInput {
  fromStageRaw: string | null | undefined;
  toStage: SharedCrmStage;
  source: CrmStageTransitionSource;
  reason?: string | null;
  lastActiveStageBeforeLost?: SharedCrmStage | null;
}

export interface StageTransitionDecision {
  valid: boolean;
  fromStage: SharedCrmStage;
  toStage: SharedCrmStage;
  isReopen: boolean;
  isLost: boolean;
  error: string | null;
}

/**
 * Validates every CRM prospect stage transition centrally.
 * - Rejects invalid jumps (e.g. Discovered -> Sent/Replied/Won manually or AI promoting to Sent/Won).
 * - Preserves Lost/Reopen semantics safely without reopening directly to Won or Lost.
 */
export function validateCrmStageTransition(
  input: ValidateStageTransitionInput,
): StageTransitionDecision {
  const fromStage = normalizeCrmStage(input.fromStageRaw);
  const toStage = input.toStage;

  if (fromStage === toStage) {
    return {
      valid: false,
      fromStage,
      toStage,
      isReopen: false,
      isLost: false,
      error: `Prospect is already in "${fromStage}" stage.`,
    };
  }

  const allowedBySource = SYSTEM_ALLOWED_DESTINATIONS[input.source];
  if (!allowedBySource.includes(toStage)) {
    return {
      valid: false,
      fromStage,
      toStage,
      isReopen: false,
      isLost: false,
      error: `Transition source "${input.source}" is not permitted to set stage "${toStage}".`,
    };
  }

  const permittedNext = PERMITTED_TRANSITIONS[fromStage];
  if (!permittedNext.includes(toStage)) {
    return {
      valid: false,
      fromStage,
      toStage,
      isReopen: false,
      isLost: false,
      error: `Invalid CRM stage transition: "${fromStage}" cannot move directly to "${toStage}".`,
    };
  }

  // If reopening from Lost cleanly, reject reopening into a higher stage than prior active stage unless moving to Discovered/Qualified
  if (fromStage === 'Lost' && input.lastActiveStageBeforeLost) {
    const prior = input.lastActiveStageBeforeLost;
    const reopenCandidates: SharedCrmStage[] =
      prior === 'Discovered'
        ? ['Discovered', 'Qualified']
        : prior === 'Qualified'
          ? ['Discovered', 'Qualified']
          : ['Discovered', 'Qualified', prior];
    if (!reopenCandidates.includes(toStage)) {
      return {
        valid: false,
        fromStage,
        toStage,
        isReopen: false,
        isLost: false,
        error: `Reopened prospect can return to "${prior}", "Qualified", or "Discovered" — not "${toStage}".`,
      };
    }
  }

  return {
    valid: true,
    fromStage,
    toStage,
    isReopen: fromStage === 'Lost' && toStage !== 'Lost',
    isLost: toStage === 'Lost',
    error: null,
  };
}

/**
 * Computes whether a background Phase 5 milestone (draft created vs confirmed send)
 * should advance CRM stage without ever moving Replied/Meeting/Won/Lost backwards.
 */
export function resolveAutoAdvanceTargetStage(
  currentStageRaw: string | null | undefined,
  event: 'draft_generated' | 'email_sent',
): SharedCrmStage | null {
  const current = normalizeCrmStage(currentStageRaw);
  if (event === 'draft_generated') {
    return current === 'Discovered' || current === 'Qualified' ? 'Drafted' : null;
  }
  if (event === 'email_sent') {
    return current === 'Discovered' || current === 'Qualified' || current === 'Drafted'
      ? 'Sent'
      : null;
  }
  return null;
}

export function getSuggestedReopenStage(
  history: ReadonlyArray<{ toStage: SharedCrmStage }>,
): SharedCrmStage {
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i]!;
    if (entry.toStage !== 'Lost' && entry.toStage !== 'Won') {
      return entry.toStage;
    }
  }
  return 'Qualified';
}
