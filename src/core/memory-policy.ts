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

export interface HardwareThrottleProfile {
  allowHeavyParquet: boolean;
  duckdbMemoryLimit: '512MB' | '768MB' | '1GB';
  duckdbThreads: number;
  httpConcurrency: number;
  renderWindowAllowed: boolean;
  reason: string;
}

/**
 * Hardware-aware resource profile tuned for Windows laptops (e.g. Ryzen 5 5500U / 16 GB RAM).
 * Scales down DuckDB threads/memory and concurrency when free RAM is moderate/low or on battery.
 */
export function resolveHardwareThrottleProfile(input: {
  freeSystemMB: number;
  onBatteryPower: boolean;
}): HardwareThrottleProfile {
  const freeMb = Number.isFinite(input.freeSystemMB) ? Math.max(0, input.freeSystemMB) : 0;

  if (freeMb < 2048) {
    return {
      allowHeavyParquet: false,
      duckdbMemoryLimit: '512MB',
      duckdbThreads: 1,
      httpConcurrency: 1,
      renderWindowAllowed: false,
      reason: `Low free RAM (${Math.round(freeMb)} MB < 2048 MB): heavy Parquet/Chromium/Ollama paused.`,
    };
  }

  if (input.onBatteryPower || freeMb < 3072) {
    return {
      allowHeavyParquet: false,
      duckdbMemoryLimit: '512MB',
      duckdbThreads: 2,
      httpConcurrency: 2,
      renderWindowAllowed: !input.onBatteryPower && freeMb >= 2560,
      reason: input.onBatteryPower
        ? 'On battery power: throttled to 2 threads and lightweight Overpass/HTTP only.'
        : `Moderate free RAM (${Math.round(freeMb)} MB < 3072 MB): throttled to 512MB DuckDB / 2 threads.`,
    };
  }

  if (freeMb < 6144) {
    return {
      allowHeavyParquet: true,
      duckdbMemoryLimit: '768MB',
      duckdbThreads: 2,
      httpConcurrency: 3,
      renderWindowAllowed: true,
      reason: `Balanced AC profile (${Math.round(freeMb)} MB free): DuckDB capped at 768MB / 2 threads.`,
    };
  }

  return {
    allowHeavyParquet: true,
    duckdbMemoryLimit: '1GB',
    duckdbThreads: 4,
    httpConcurrency: 4,
    renderWindowAllowed: true,
    reason: `Standard AC profile (${Math.round(freeMb)} MB free): up to 1GB DuckDB / 4 threads.`,
  };
}
