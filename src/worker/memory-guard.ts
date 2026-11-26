import os from 'node:os';
import {
  DEFAULT_MEMORY_THRESHOLDS,
  evaluateMemoryGuard,
  type MemoryGuardThresholds,
} from '../core/memory-policy';

export interface MemorySnapshot {
  paused: boolean;
  reason: string;
  freeSystemMB: number;
  totalSystemMB: number;
  workerRssMB: number;
}

const BYTES_PER_MB = 1024 * 1024;

export class MemoryGuard {
  private paused = false;

  constructor(private readonly thresholds: MemoryGuardThresholds = DEFAULT_MEMORY_THRESHOLDS) {}

  sample(): MemorySnapshot {
    const freeSystemMB = Math.round(os.freemem() / BYTES_PER_MB);
    const totalSystemMB = Math.max(1, Math.round(os.totalmem() / BYTES_PER_MB));
    const workerRssMB = Math.round(process.memoryUsage().rss / BYTES_PER_MB);

    const decision = evaluateMemoryGuard(freeSystemMB, this.paused, this.thresholds);
    this.paused = decision.paused;

    return {
      paused: decision.paused,
      reason: decision.reason,
      freeSystemMB,
      totalSystemMB,
      workerRssMB,
    };
  }
}
