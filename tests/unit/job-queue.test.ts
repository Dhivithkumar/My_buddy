import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/client';
import { JobRepository } from '../../src/db/job-repo';
import { runMigrations } from '../../src/db/migrate';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'test.db');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('SQLite migrations and JobRepository', () => {
  it('initializes SQLite with WAL mode, 64MB cache cap, and idempotent migrations', () => {
    const dbPath = createTempDbPath();
    const db = openDatabase({ dbPath });
    try {
      const firstRun = runMigrations(db);
      expect(firstRun).toEqual([
        '001_initial',
        '002_phase1_catalog_campaigns',
        '003_phase2_discovery_entities',
        '004_phase3_webintel_contacts_evidence',
        '005_phase4_opportunities_scoring',
        '006_phase5_ai_outreach_gmail',
        '007_phase6_crm_reminders_insights',
        '008_phase6b_daily_lead_drop',
        '009_phase7_evidence_depth',
        '010_phase8_learning_hardening',
        '011_custom_categories_and_discovery_goals',
        '012_research_owner_and_service_opportunities',
        '013_outreach_modes_autosend_and_sequences',
        '014_daily_routine_notifications',
      ]);

      const secondRun = runMigrations(db);
      expect(secondRun).toEqual([
        '001_initial',
        '002_phase1_catalog_campaigns',
        '003_phase2_discovery_entities',
        '004_phase3_webintel_contacts_evidence',
        '005_phase4_opportunities_scoring',
        '006_phase5_ai_outreach_gmail',
        '007_phase6_crm_reminders_insights',
        '008_phase6b_daily_lead_drop',
        '009_phase7_evidence_depth',
        '010_phase8_learning_hardening',
        '011_custom_categories_and_discovery_goals',
        '012_research_owner_and_service_opportunities',
        '013_outreach_modes_autosend_and_sequences',
        '014_daily_routine_notifications',
      ]);

      const cacheSize = db.pragma('cache_size', { simple: true });
      expect(cacheSize).toBe(-65536);

      const journalMode = db.pragma('journal_mode', { simple: true });
      expect(journalMode).toBe('wal');
    } finally {
      db.close();
    }
  });

  it('leases jobs exclusively, reclaims expired leases, and retries with backoff until dead', () => {
    const dbPath = createTempDbPath();
    const db = openDatabase({ dbPath });
    try {
      runMigrations(db);
      const repo = new JobRepository(db);

      const created = repo.enqueueDummy(
        { label: 'Retry test', delayMs: 0, shouldFailOnce: false },
        { maxAttempts: 2, nowMs: 1000 },
      );
      expect(created.status).toBe('queued');

      const claimed1 = repo.claimNextJob('worker-a', 5000, 1000);
      expect(claimed1?.id).toBe(created.id);
      expect(claimed1?.status).toBe('running');
      expect(claimed1?.attempts).toBe(1);
      expect(claimed1?.leaseOwner).toBe('worker-a');

      // Second worker cannot double-claim while lease is valid
      expect(repo.claimNextJob('worker-b', 5000, 2000)).toBeNull();

      // Simulate lease expiry without completion
      expect(repo.reclaimExpiredLeases(6500)).toBe(1);
      const reclaimed = repo.getById(created.id);
      expect(reclaimed?.status).toBe('queued');
      expect(reclaimed?.leaseOwner).toBeNull();

      // Claim attempt 2 and fail it -> exceeds maxAttempts (2) -> dead
      const claimed2 = repo.claimNextJob('worker-b', 5000, 6500);
      expect(claimed2?.attempts).toBe(2);

      const failed = repo.failJob(created.id, 'worker-b', 'Fatal failure', 7000);
      expect(failed?.status).toBe('dead');
      expect(failed?.lastError).toBe('Fatal failure');
    } finally {
      db.close();
    }
  });

  it('applies exponential backoff on transient failure before completing on retry', () => {
    const dbPath = createTempDbPath();
    const db = openDatabase({ dbPath });
    try {
      runMigrations(db);
      const repo = new JobRepository(db);

      const job = repo.enqueueDummy(
        { label: 'Backoff test', delayMs: 0, shouldFailOnce: true },
        { maxAttempts: 3, nowMs: 1000 },
      );

      const attempt1 = repo.claimNextJob('worker-a', 5000, 1000);
      expect(attempt1?.attempts).toBe(1);

      const afterFail = repo.failJob(
        job.id,
        'worker-a',
        'Transient failure',
        2000,
        { baseDelayMs: 1000, maxDelayMs: 10_000 },
      );
      expect(afterFail?.status).toBe('queued');
      expect(afterFail?.availableAt).toBe(3000);

      // Not claimable before backoff expires
      expect(repo.claimNextJob('worker-a', 5000, 2999)).toBeNull();

      // Claimable once availableAt is reached
      const attempt2 = repo.claimNextJob('worker-a', 5000, 3000);
      expect(attempt2?.attempts).toBe(2);

      const completed = repo.completeJob(job.id, 'worker-a', { ok: true }, 3100);
      expect(completed).toBe(true);
      expect(repo.getById(job.id)?.status).toBe('completed');
    } finally {
      db.close();
    }
  });

  it('persists queued jobs across database close and reopen (restart survival)', () => {
    const dbPath = createTempDbPath();
    let jobId = '';

    const dbFirstSession = openDatabase({ dbPath });
    try {
      runMigrations(dbFirstSession);
      const repo = new JobRepository(dbFirstSession);
      const job = repo.enqueueDummy(
        { label: 'Survive restart', delayMs: 10, shouldFailOnce: false },
        { nowMs: 5000 },
      );
      jobId = job.id;
    } finally {
      dbFirstSession.close();
    }

    const dbSecondSession = openDatabase({ dbPath });
    try {
      runMigrations(dbSecondSession);
      const repoAfterRestart = new JobRepository(dbSecondSession);
      const persisted = repoAfterRestart.getById(jobId);
      expect(persisted).not.toBeNull();
      expect(persisted?.status).toBe('queued');

      const claimed = repoAfterRestart.claimNextJob('worker-restarted', 5000, 6000);
      expect(claimed?.id).toBe(jobId);
      expect(repoAfterRestart.completeJob(jobId, 'worker-restarted', { done: true }, 6100)).toBe(
        true,
      );
      expect(repoAfterRestart.getById(jobId)?.status).toBe('completed');
    } finally {
      dbSecondSession.close();
    }
  });
});
