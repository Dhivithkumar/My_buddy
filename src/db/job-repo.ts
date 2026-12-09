import { randomUUID } from 'node:crypto';
import {
  computeRetryAtMs,
  resolveFailureStatus,
  type JobStatus,
  type RetryPolicy,
} from '../core/job-queue-logic';
import type { DummyJobPayload, JobRecord } from '../shared/schemas';
import type { SqliteDatabase } from './client';

interface JobRow {
  id: string;
  type: string;
  payload_json: string;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  available_at: number;
  lease_owner: string | null;
  lease_expires_at: number | null;
  last_error: string | null;
  result_json: string | null;
  created_at: number;
  updated_at: number;
}

function mapJobRow(row: JobRow): JobRecord {
  return {
    id: row.id,
    type: row.type,
    payloadJson: row.payload_json,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    availableAt: row.available_at,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    lastError: row.last_error,
    resultJson: row.result_json,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class JobRepository {
  constructor(private readonly db: SqliteDatabase) {}

  enqueueDummy(
    payload: DummyJobPayload,
    options: { maxAttempts?: number; nowMs?: number } = {},
  ): JobRecord {
    return this.enqueueJob('dummy', payload, options);
  }

  enqueueJob(
    type: string,
    payload: unknown,
    options: { maxAttempts?: number; nowMs?: number; dedupeKey?: string | null } = {},
  ): JobRecord {
    const nowMs = options.nowMs ?? Date.now();
    const maxAttempts = options.maxAttempts ?? 3;
    const dedupeKey = options.dedupeKey?.trim() || null;

    if (dedupeKey) {
      const existingActive = this.db
        .prepare<[string], JobRow>(
          `SELECT * FROM jobs
           WHERE dedupe_key = ? AND status IN ('queued', 'running')
           LIMIT 1`,
        )
        .get(dedupeKey);
      if (existingActive) {
        return mapJobRow(existingActive);
      }
    }

    const id = randomUUID();
    const payloadJson = JSON.stringify(payload);

    this.db
      .prepare(
        `INSERT INTO jobs (
          id, type, payload_json, status, attempts, max_attempts,
          available_at, lease_owner, lease_expires_at, last_error, result_json,
          dedupe_key, created_at, updated_at
        ) VALUES (?, ?, ?, 'queued', 0, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?)`,
      )
      .run(id, type, payloadJson, maxAttempts, nowMs, dedupeKey, nowMs, nowMs);

    const created = this.getById(id);
    if (!created) {
      throw new Error(`Failed to load newly inserted job ${id}`);
    }
    return created;
  }

  cancelJob(jobId: string, reason = 'Cancelled by user'): boolean {
    const info = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'dead',
             lease_owner = NULL,
             lease_expires_at = NULL,
             last_error = ?,
             updated_at = ?
         WHERE id = ? AND status IN ('queued', 'running')`,
      )
      .run(reason, Date.now(), jobId);
    return info.changes > 0;
  }

  releaseOnShutdown(jobId: string, workerId: string): boolean {
    const now = Date.now();
    const info = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'queued',
             attempts = MAX(0, attempts - 1),
             available_at = ?,
             lease_owner = NULL,
             lease_expires_at = NULL,
             updated_at = ?
         WHERE id = ? AND status = 'running' AND lease_owner = ?`,
      )
      .run(now, now, jobId, workerId);
    return info.changes > 0;
  }

  getById(id: string): JobRecord | null {
    const row = this.db
      .prepare<[string], JobRow>('SELECT * FROM jobs WHERE id = ?')
      .get(id);
    return row ? mapJobRow(row) : null;
  }

  listRecent(limit = 25): JobRecord[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db
      .prepare<[number], JobRow>('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit);
    return rows.map(mapJobRow);
  }

  reclaimExpiredLeases(nowMs: number = Date.now()): number {
    const tx = this.db.transaction(() => {
      const expired = this.db
        .prepare<[number], Pick<JobRow, 'id' | 'attempts' | 'max_attempts'>>(
          `SELECT id, attempts, max_attempts
           FROM jobs
           WHERE status = 'running'
             AND lease_expires_at IS NOT NULL
             AND lease_expires_at <= ?`,
        )
        .all(nowMs);

      const updateStmt = this.db.prepare(
        `UPDATE jobs
         SET status = ?,
             available_at = ?,
             lease_owner = NULL,
             lease_expires_at = NULL,
             last_error = ?,
             updated_at = ?
         WHERE id = ?`,
      );

      for (const row of expired) {
        const nextStatus = resolveFailureStatus(row.attempts, row.max_attempts);
        const errorText =
          nextStatus === 'queued'
            ? 'Lease expired before completion; re-queued'
            : 'Lease expired and max attempts exhausted';
        updateStmt.run(nextStatus, nowMs, errorText, nowMs, row.id);
      }

      return expired.length;
    });

    return tx.immediate();
  }

  claimNextJob(
    workerId: string,
    leaseDurationMs: number,
    nowMs: number = Date.now(),
  ): JobRecord | null {
    const tx = this.db.transaction(() => {
      const candidate = this.db
        .prepare<[number], JobRow>(
          `SELECT * FROM jobs
           WHERE status = 'queued' AND available_at <= ?
           ORDER BY available_at ASC, created_at ASC
           LIMIT 1`,
        )
        .get(nowMs);

      if (!candidate) {
        return null;
      }

      const nextAttempts = candidate.attempts + 1;
      const leaseExpiresAt = nowMs + leaseDurationMs;

      const info = this.db
        .prepare(
          `UPDATE jobs
           SET status = 'running',
               attempts = ?,
               lease_owner = ?,
               lease_expires_at = ?,
               updated_at = ?
           WHERE id = ? AND status = 'queued'`,
        )
        .run(nextAttempts, workerId, leaseExpiresAt, nowMs, candidate.id);

      if (info.changes === 0) {
        return null;
      }

      return this.getById(candidate.id);
    });

    return tx.immediate();
  }

  renewLease(
    jobId: string,
    workerId: string,
    leaseDurationMs: number,
    nowMs: number = Date.now(),
  ): boolean {
    const info = this.db
      .prepare(
        `UPDATE jobs
         SET lease_expires_at = ?, updated_at = ?
         WHERE id = ? AND status = 'running' AND lease_owner = ?`,
      )
      .run(nowMs + leaseDurationMs, nowMs, jobId, workerId);
    return info.changes > 0;
  }

  completeJob(
    jobId: string,
    workerId: string,
    result: unknown,
    nowMs: number = Date.now(),
  ): boolean {
    const info = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'completed',
             lease_owner = NULL,
             lease_expires_at = NULL,
             last_error = NULL,
             result_json = ?,
             updated_at = ?
         WHERE id = ? AND status = 'running' AND lease_owner = ?`,
      )
      .run(JSON.stringify(result), nowMs, jobId, workerId);
    return info.changes > 0;
  }

  failJob(
    jobId: string,
    workerId: string,
    errorMessage: string,
    nowMs: number = Date.now(),
    retryPolicy?: RetryPolicy,
  ): JobRecord | null {
    const tx = this.db.transaction(() => {
      const current = this.db
        .prepare<[string, string], JobRow>(
          `SELECT * FROM jobs WHERE id = ? AND status = 'running' AND lease_owner = ?`,
        )
        .get(jobId, workerId);

      if (!current) {
        return null;
      }

      const nextStatus = resolveFailureStatus(current.attempts, current.max_attempts);
      const nextAvailableAt =
        nextStatus === 'queued'
          ? computeRetryAtMs(nowMs, current.attempts, retryPolicy)
          : current.available_at;

      this.db
        .prepare(
          `UPDATE jobs
           SET status = ?,
               available_at = ?,
               lease_owner = NULL,
               lease_expires_at = NULL,
               last_error = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(nextStatus, nextAvailableAt, errorMessage, nowMs, jobId);

      return this.getById(jobId);
    });

    return tx.immediate();
  }

  /**
   * Immediately moves a job to 'dead' without retrying on deterministic validation failures.
   */
  failJobNonRetryable(
    jobId: string,
    workerId: string,
    errorMessage: string,
    nowMs: number = Date.now(),
  ): JobRecord | null {
    const info = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'dead',
             lease_owner = NULL,
             lease_expires_at = NULL,
             last_error = ?,
             updated_at = ?
         WHERE id = ? AND status = 'running' AND lease_owner = ?`,
      )
      .run(errorMessage, nowMs, jobId, workerId);
    if (info.changes === 0) {
      return null;
    }
    return this.getById(jobId);
  }
}
