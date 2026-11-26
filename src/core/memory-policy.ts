export interface MemoryGuardThresholds {
  /** Pause claiming new heavy/background jobs when free system RAM drops below this value (MB). */
  pauseBelowMB: number;
  /** Resume claiming jobs only after free system RAM rises above this value (MB). */
  resumeAboveMB: number;
}

export interface MemoryGuardDecision {
  paused: boolean;
  reason: string;
}

export const DEFAULT_MEMORY_THRESHOLDS: MemoryGuardThresholds = {
  pauseBelowMB: 2048,
  resumeAboveMB: 2560,
};

/**
 * Evaluates whether the worker should pause or resume job execution based on
 * free system RAM with hysteresis to prevent rapid oscillation.
 */
export function evaluateMemoryGuard(
  freeSystemMB: number,
  currentlyPaused: boolean,
  thresholds: MemoryGuardThresholds = DEFAULT_MEMORY_THRESHOLDS,
): MemoryGuardDecision {
  if (!Number.isFinite(freeSystemMB) || freeSystemMB < 0) {
    return {
      paused: true,
      reason: 'Invalid free memory reading; pausing defensively',
    };
  }

  if (currentlyPaused) {
    if (freeSystemMB > thresholds.resumeAboveMB) {
      return {
        paused: false,
        reason: `Free RAM (${Math.round(freeSystemMB)} MB) rose above ${thresholds.resumeAboveMB} MB`,
      };
    }
    return {
      paused: true,
      reason: `Waiting for free RAM (${Math.round(freeSystemMB)} MB) to exceed ${thresholds.resumeAboveMB} MB`,
    };
  }

  if (freeSystemMB < thresholds.pauseBelowMB) {
    return {
      paused: true,
      reason: `Free RAM (${Math.round(freeSystemMB)} MB) dropped below ${thresholds.pauseBelowMB} MB`,
    };
  }

  return {
    paused: false,
    reason: 'System memory within healthy bounds',
  };
}
