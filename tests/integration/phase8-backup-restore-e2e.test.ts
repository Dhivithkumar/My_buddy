import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { MainBackupService } from '../../src/main/hardening/backup-service';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-p8-backup-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    if (fs.existsSync(d)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }
});

describe('Phase 8 Integration: VACUUM INTO Backup, Validation & Restore Safety Rollback', () => {
  it('creates consistent WAL backups, validates integrity/FKs, guards low disk space, restores cleanly, and rolls back on failure', async () => {
    const workDir = makeTempDir();
    const dbPath = path.join(workDir, 'live.db');
    let activeDb: SqliteDatabase = openDatabase({ dbPath });
    try {
      runMigrations(activeDb);

      // Insert business while WAL journal is open and active
      activeDb
        .prepare(
          `INSERT INTO business (
             id, display_name, name_norm, category_code, country_code, status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'Discovered', ?, ?)`,
        )
        .run(
          'biz-before-backup',
          'Original Clinic',
          'original clinic',
          'dental_clinic',
          'US',
          '2026-11-27T08:00:00Z',
          '2026-11-27T08:00:00Z',
        );

      let paused = 0;
      let resumed = 0;

      const service = new MainBackupService(
        {
          getDbPath: () => dbPath,
          getCurrentDb: () => activeDb,
          setCurrentDb: (nextDb) => {
            activeDb = nextDb;
          },
          pauseBackgroundWork: async () => {
            paused += 1;
          },
          resumeBackgroundWork: () => {
            resumed += 1;
          },
        },
        undefined,
      );

      const backup1 = service.createBackup({ trigger: 'manual', nowIso: '2026-11-27T09:00:00Z' });
      expect(fs.existsSync(backup1.filePath)).toBe(true);

      const validation = service.validateBackupFile(backup1.filePath);
      expect(validation.valid).toBe(true);
      expect(validation.integrityOk).toBe(true);
      expect(validation.fkOk).toBe(true);
      expect(validation.businessCount).toBe(1);

      // Reject corrupt non-SQLite file
      const corruptPath = path.join(workDir, 'corrupt.sqlite');
      fs.writeFileSync(corruptPath, Buffer.alloc(8192, 0x7a));
      const badValidation = service.validateBackupFile(corruptPath);
      expect(badValidation.valid).toBe(false);
      expect(badValidation.integrityOk).toBe(false);

      // Guard insufficient disk space cleanly
      const lowDiskService = new MainBackupService(
        {
          getDbPath: () => dbPath,
          getCurrentDb: () => activeDb,
          setCurrentDb: (nextDb) => {
            activeDb = nextDb;
          },
          pauseBackgroundWork: async () => {},
          resumeBackgroundWork: () => {},
        },
        undefined,
        {
          backupsDir: path.join(workDir, 'low-disk-backups'),
          statFs: { getAvailableBytes: () => 512 * 1024 }, // 512 KB < 64 MB minimum headroom
        },
      );
      expect(() => lowDiskService.createBackup({ trigger: 'manual' })).toThrow(/disk space/i);

      // Mutate DB AFTER backup1 was taken
      activeDb
        .prepare(
          `INSERT INTO business (
             id, display_name, name_norm, category_code, country_code, status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'Discovered', ?, ?)`,
        )
        .run(
          'biz-after-backup',
          'Later Mutated Co',
          'later mutated co',
          'bakery',
          'US',
          '2026-11-27T10:00:00Z',
          '2026-11-27T10:00:00Z',
        );

      // Simulated post-swap failure MUST roll back cleanly with zero lost data
      await expect(
        service.restoreFromBackup({
          sourceFilePath: backup1.filePath,
          simulatePostSwapFailure: true,
        }),
      ).rejects.toThrow(/Simulated post-restore verification failure/i);

      const rowsAfterRollback = activeDb
        .prepare<[], { id: string }>('SELECT id FROM business ORDER BY id')
        .all()
        .map((r) => r.id);
      expect(rowsAfterRollback).toEqual(['biz-after-backup', 'biz-before-backup']);

      // Now perform valid restore back to backup1 and confirm safety snapshot created
      const restoreRes = await service.restoreFromBackup({ sourceFilePath: backup1.filePath });
      expect(restoreRes.integrityOk).toBe(true);
      expect(restoreRes.safetyBackupFile).toMatch(/^pre-restore-safety-/);
      expect(paused).toBe(2);
      expect(resumed).toBe(2);

      const rowsAfterRestore = activeDb
        .prepare<[], { id: string }>('SELECT id FROM business')
        .all()
        .map((r) => r.id);
      expect(rowsAfterRestore).toEqual(['biz-before-backup']);
    } finally {
      try {
        activeDb.close();
      } catch {
        // already closed
      }
    }
  });
});
