export type JobStatus = 'queued' | 'running' | 'completed' | 'dead';

export interface RetryPolicy {
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  baseDelayMs: 1000,
  maxDelayMs: 60_000,
};

/**
 * Computes the next eligible epoch timestamp (ms) after a failed attempt
 * using bounded exponential backoff.
 */
export function computeRetryAtMs(
  nowMs: number,
  attempt: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const backoffMs = Math.min(
    policy.maxDelayMs,
    policy.baseDelayMs * Math.pow(2, safeAttempt - 1),
  );
  return nowMs + backoffMs;
}

/**
 * Determines whether an active lease has expired and can be reclaimed.
 */
export function isLeaseExpired(leaseExpiresAtMs: number | null, nowMs: number): boolean {
  if (leaseExpiresAtMs === null) {
    return true;
  }
  return leaseExpiresAtMs <= nowMs;
}

/**
 * Determines the next job status after an execution failure.
 */
export function resolveFailureStatus(attempts: number, maxAttempts: number): 'queued' | 'dead' {
  return attempts < maxAttempts ? 'queued' : 'dead';
}
