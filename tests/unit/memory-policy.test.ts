import { describe, expect, it } from 'vitest';
import { DEFAULT_MEMORY_THRESHOLDS, evaluateMemoryGuard } from '../../src/core/memory-policy';

describe('evaluateMemoryGuard', () => {
  it('stays running when free RAM is above pause threshold', () => {
    const decision = evaluateMemoryGuard(3000, false, DEFAULT_MEMORY_THRESHOLDS);
    expect(decision.paused).toBe(false);
  });

  it('pauses when free RAM drops below 2048 MB', () => {
    const decision = evaluateMemoryGuard(1900, false, DEFAULT_MEMORY_THRESHOLDS);
    expect(decision.paused).toBe(true);
  });

  it('stays paused inside hysteresis band between 2048 MB and 2560 MB', () => {
    const stillPaused = evaluateMemoryGuard(2300, true, DEFAULT_MEMORY_THRESHOLDS);
    expect(stillPaused.paused).toBe(true);

    const atBoundary = evaluateMemoryGuard(2560, true, DEFAULT_MEMORY_THRESHOLDS);
    expect(atBoundary.paused).toBe(true);
  });

  it('resumes only after free RAM rises above 2560 MB', () => {
    const resumed = evaluateMemoryGuard(2561, true, DEFAULT_MEMORY_THRESHOLDS);
    expect(resumed.paused).toBe(false);
  });

  it('pauses defensively on invalid readings', () => {
    expect(evaluateMemoryGuard(Number.NaN, false).paused).toBe(true);
    expect(evaluateMemoryGuard(-10, false).paused).toBe(true);
  });
});
