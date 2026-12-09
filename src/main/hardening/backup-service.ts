import fs from 'node:fs';
import path from 'node:path';
import type { Logger } from 'pino';
import {
  computeRequiredBackupFreeBytes,
  formatBackupFilename,
  formatSafetyBackupFilename,
  isDailyBackupDue,
  REQUIRED_BACKUP_TABLES,
} from '../../core/hardening';
import { newUlid, nowIsoUtc } from '../../core/ids';
import { openDatabase, type SqliteDatabase } from '../../db/client';
import { runMigrations } from '../../db/migrate';
import { AuditRepository } from '../../db/repo/audit-repo';
import { SettingRepository } from '../../db/repo/setting-repo';
import type {
  BackupFileInfo,
  BackupStatusDto,
  BackupValidationDto,
} from '../../shared/types';

const MAX_RETAINED_DAILY_BACKUPS = 14;

export interface BackupStatFsProvider {
  getAvailableBytes: (dirPath: string) => number;
}

const defaultStatFsProvider: BackupStatFsProvider = {
  getAvailableBytes: (dirPath: string): number => {
    const stat = fs.statfsSync(dirPath);
    return Number(stat.bavail) * Number(stat.bsize);
  },
};

export interface RestoreLifecycleHooks {
  getDbPath: () => string;
  getCurrentDb: () => SqliteDatabase;
  setCurrentDb: (nextDb: SqliteDatabase) => void;
  pauseBackgroundWork: () => Promise<void>;
  resumeBackgroundWork: () => void;
}

export class MainBackupService {
  private inProgress = false;
  private readonly backupsDir: string;
  private readonly statFs: BackupStatFsProvider;

  constructor(
    private readonly hooks: RestoreLifecycleHooks,
    private readonly logger?: Logger,
    options?: {
      backupsDir?: string;
      statFs?: BackupStatFsProvider;
    },
  ) {
    this.backupsDir =
      options?.backupsDir ?? path.join(path.dirname(hooks.getDbPath()), 'backups');
    this.statFs = options?.statFs ?? defaultStatFsProvider;
  }

  getBackupsDir(): string {
    fs.mkdirSync(this.backupsDir, { recursive: true });
    return this.backupsDir;
  }

  private getFileSizeSafe(p: string): number {
    try {
      return fs.existsSync(p) ? fs.statSync(p).size : 0;
    } catch {
      return 0;
    }
  }

  listBackupFiles(): BackupFileInfo[] {
    const dir = this.getBackupsDir();
    const entries = fs.readdirSync(dir).filter((name) => name.endsWith('.sqlite'));
    return entries
      .map((fileName) => {
        const filePath = path.join(dir, fileName);
        const st = fs.statSync(filePath);
        return {
          fileName,
          filePath,
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString(),
          isSafetyBackup: fileName.startsWith('pre-restore-safety-'),
        };
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  getStatus(nowIso: string = nowIsoUtc()): BackupStatusDto {
    const db = this.hooks.getCurrentDb();
    const meta = new SettingRepository(db).getBackupStatusMeta();
    return {
      backupsDir: this.getBackupsDir(),
      lastBackupAt: meta.lastBackupAt,
      lastBackupFile: meta.lastBackupFile,
      lastBackupSizeBytes: meta.lastBackupSizeBytes,
      lastError: meta.lastError,
      isDueForDailyBackup: isDailyBackupDue(meta.lastBackupAt, nowIso),
      backups: this.listBackupFiles(),
    };
  }

  async runDailyBackupIfDue(nowIso: string = nowIsoUtc()): Promise<BackupFileInfo | null> {
    if (!this.getStatus(nowIso).isDueForDailyBackup) {
      return null;
    }
    return this.createBackup({ trigger: 'daily', nowIso });
  }

  createBackup(input?: {
    trigger?: 'manual' | 'daily' | 'pre_restore';
    nowIso?: string;
    destinationPath?: string;
  }): BackupFileInfo {
    if (this.inProgress && input?.trigger !== 'pre_restore') {
      throw new Error('A backup or restore operation is already in progress.');
    }

    const trigger = input?.trigger ?? 'manual';
    const nowIso = input?.nowIso ?? nowIsoUtc();
    const db = this.hooks.getCurrentDb();
    const settingRepo = new SettingRepository(db);
    const auditRepo = new AuditRepository(db);
    const backupsDir = this.getBackupsDir();

    const dbPath = this.hooks.getDbPath();
    const dbBytes = this.getFileSizeSafe(dbPath);
    const walBytes = this.getFileSizeSafe(`${dbPath}-wal`);
    const requiredFreeBytes = computeRequiredBackupFreeBytes(dbBytes, walBytes);
    const availableBytes = this.statFs.getAvailableBytes(backupsDir);

    if (availableBytes < requiredFreeBytes) {
      const errMsg = `Insufficient disk space for SQLite backup (available: ${Math.round(
        availableBytes / (1024 * 1024),
      )} MB, required: ${Math.round(requiredFreeBytes / (1024 * 1024))} MB).`;
      if (trigger !== 'pre_restore') {
        settingRepo.updateBackupStatusMeta({ lastError: errMsg });
      }
      throw new Error(errMsg);
    }

    const fileName =
      trigger === 'pre_restore'
        ? formatSafetyBackupFilename(nowIso, newUlid())
        : formatBackupFilename(nowIso, newUlid());
    const finalPath = input?.destinationPath
      ? path.resolve(input.destinationPath)
      : path.join(backupsDir, fileName);
    const tmpPath = `${finalPath}.${newUlid()}.tmp`;

    fs.mkdirSync(path.dirname(finalPath), { recursive: true });
    if (trigger !== 'pre_restore') {
      this.inProgress = true;
    }

    try {
      // Atomic consistent snapshot safe with active WAL connections
      db.prepare('VACUUM INTO ?').run(tmpPath);

      const validation = this.validateBackupFile(tmpPath);
      if (!validation.valid) {
        throw new Error(validation.error ?? 'Backup failed post-creation integrity check.');
      }

      if (fs.existsSync(finalPath)) {
        fs.unlinkSync(finalPath);
      }
      fs.renameSync(tmpPath, finalPath);

      const finalSize = fs.statSync(finalPath).size;
      if (trigger !== 'pre_restore') {
        settingRepo.updateBackupStatusMeta({
          lastBackupAt: nowIso,
          lastBackupFile: path.basename(finalPath),
          lastBackupSizeBytes: finalSize,
          lastError: null,
        });

        auditRepo.record({
          actor: trigger === 'manual' ? 'human' : 'system',
          action: 'backup.created',
          entity: 'database',
          entityId: path.basename(finalPath),
          after: {
            trigger,
            sizeBytes: finalSize,
            createdAt: nowIso,
          },
        });

        this.pruneOldDailyBackups();
      }

      this.logger?.info({ trigger, file: path.basename(finalPath), finalSize }, 'SQLite backup created');
      return {
        fileName: path.basename(finalPath),
        filePath: finalPath,
        sizeBytes: finalSize,
        createdAt: nowIso,
        isSafetyBackup: trigger === 'pre_restore',
      };
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
      }
      const msg = err instanceof Error ? err.message : 'SQLite backup failed.';
      if (trigger !== 'pre_restore') {
        try {
          settingRepo.updateBackupStatusMeta({ lastError: msg });
        } catch {
          // ignore secondary error
        }
      }
      throw new Error(msg);
    } finally {
      if (trigger !== 'pre_restore') {
        this.inProgress = false;
      }
    }
  }

  private pruneOldDailyBackups(): void {
    const regularBackups = this.listBackupFiles().filter((b) => !b.isSafetyBackup);
    const toDelete = regularBackups.slice(MAX_RETAINED_DAILY_BACKUPS);
    for (const old of toDelete) {
      try {
        fs.unlinkSync(old.filePath);
      } catch {
        // non-fatal cleanup failure
      }
    }
  }

  validateBackupFile(candidatePath: string): BackupValidationDto {
    const resolved = path.resolve(candidatePath);
    const fileName = path.basename(resolved);
    if (!fs.existsSync(resolved)) {
      return {
        valid: false,
        filePath: resolved,
        fileName,
        integrityOk: false,
        fkOk: false,
        migrationCount: 0,
        businessCount: 0,
        sizeBytes: 0,
        error: 'Backup file does not exist.',
      };
    }

    const sizeBytes = this.getFileSizeSafe(resolved);
    if (sizeBytes < 4096) {
      return {
        valid: false,
        filePath: resolved,
        fileName,
        integrityOk: false,
        fkOk: false,
        migrationCount: 0,
        businessCount: 0,
        sizeBytes,
        error: 'Backup file is empty or truncated.',
      };
    }

    // Check canonical 16-byte SQLite header before invoking native sqlite handle
    const headerBuf = Buffer.alloc(16);
    const fd = fs.openSync(resolved, 'r');
    try {
      fs.readSync(fd, headerBuf, 0, 16, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (headerBuf.toString('utf8', 0, 15) !== 'SQLite format 3' || headerBuf[15] !== 0) {
      return {
        valid: false,
        filePath: resolved,
        fileName,
        integrityOk: false,
        fkOk: false,
        migrationCount: 0,
        businessCount: 0,
        sizeBytes,
        error: 'Selected file is not a valid SQLite database archive.',
      };
    }

    let testDb: SqliteDatabase | null = null;
    try {
      testDb = openDatabase({ dbPath: resolved, readonly: true });
      const integrityRow = testDb
        .prepare<[], { integrity_check: string }>('PRAGMA integrity_check')
        .get();
      const integrityOk = integrityRow?.integrity_check === 'ok';
      if (!integrityOk) {
        return {
          valid: false,
          filePath: resolved,
          fileName,
          integrityOk: false,
          fkOk: false,
          migrationCount: 0,
          businessCount: 0,
          sizeBytes,
          error: `SQLite integrity_check failed (${integrityRow?.integrity_check ?? 'unknown'}).`,
        };
      }

      const tableRows = testDb
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table'",
        )
        .all();
      const tableSet = new Set(tableRows.map((r) => r.name));
      for (const req of REQUIRED_BACKUP_TABLES) {
        if (!tableSet.has(req)) {
          return {
            valid: false,
            filePath: resolved,
            fileName,
            integrityOk: true,
            fkOk: false,
            migrationCount: 0,
            businessCount: 0,
            sizeBytes,
            error: `Backup archive is missing required table "${req}".`,
          };
        }
      }

      const fkViolations = testDb.pragma('foreign_key_check') as unknown[];
      const fkOk = fkViolations.length === 0;
      if (!fkOk) {
        return {
          valid: false,
          filePath: resolved,
          fileName,
          integrityOk: true,
          fkOk: false,
          migrationCount: 0,
          businessCount: 0,
          sizeBytes,
          error: `Backup failed foreign_key_check (${fkViolations.length} violation(s)).`,
        };
      }

      const migCnt = testDb
        .prepare<[], { cnt: number }>('SELECT COUNT(*) as cnt FROM schema_migrations')
        .get()!.cnt;
      const bizCnt = testDb
        .prepare<[], { cnt: number }>('SELECT COUNT(*) as cnt FROM business')
        .get()!.cnt;

      return {
        valid: migCnt >= 1,
        filePath: resolved,
        fileName,
        integrityOk: true,
        fkOk: true,
        migrationCount: migCnt,
        businessCount: bizCnt,
        sizeBytes,
        error: migCnt >= 1 ? null : 'Backup contains no applied migrations.',
      };
    } catch (err) {
      return {
        valid: false,
        filePath: resolved,
        fileName,
        integrityOk: false,
        fkOk: false,
        migrationCount: 0,
        businessCount: 0,
        sizeBytes,
        error: err instanceof Error ? err.message : 'Backup file could not be opened as SQLite.',
      };
    } finally {
      try {
        testDb?.close();
      } catch {
        // ignore close error
      }
    }
  }

  async restoreFromBackup(input: {
    sourceFilePath: string;
    simulatePostSwapFailure?: boolean;
  }): Promise<{
    restoredFrom: string;
    safetyBackupFile: string;
    migrationCount: number;
    integrityOk: boolean;
  }> {
    if (this.inProgress) {
      throw new Error('Another backup or restore operation is already active.');
    }

    const validation = this.validateBackupFile(input.sourceFilePath);
    if (!validation.valid) {
      throw new Error(validation.error ?? 'Selected backup file is invalid.');
    }

    this.inProgress = true;
    const dbPath = this.hooks.getDbPath();
    let safetyBackup: BackupFileInfo | null = null;
    let closedOriginal = false;

    try {
      // 1. Pause worker & background runners cleanly before DB swap
      await this.hooks.pauseBackgroundWork();

      // 2. Always snapshot current live DB BEFORE swapping
      safetyBackup = this.createBackup({ trigger: 'pre_restore' });

      // 3. Copy candidate to local stage file first
      const stagedPath = `${dbPath}.restore.${newUlid()}.tmp`;
      fs.copyFileSync(validation.filePath, stagedPath);

      // 4. Close active DB connection and clean up stale WAL/SHM sidecars
      this.hooks.getCurrentDb().close();
      closedOriginal = true;

      for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
        if (fs.existsSync(sidecar)) {
          fs.unlinkSync(sidecar);
        }
      }

      if (fs.existsSync(dbPath)) {
        fs.unlinkSync(dbPath);
      }
      fs.renameSync(stagedPath, dbPath);

      if (input.simulatePostSwapFailure) {
        throw new Error('Simulated post-restore verification failure.');
      }

      // 5. Reopen DB, run pending migrations cleanly, and assert integrity
      const reopened = openDatabase({ dbPath });
      const applied = runMigrations(reopened);
      const postIntegrity = reopened
        .prepare<[], { integrity_check: string }>('PRAGMA integrity_check')
        .get()?.integrity_check;
      const postFk = reopened.pragma('foreign_key_check') as unknown[];

      if (postIntegrity !== 'ok' || postFk.length > 0) {
        reopened.close();
        throw new Error('Restored database failed post-restore integrity verification.');
      }

      this.hooks.setCurrentDb(reopened);
      closedOriginal = false;

      new AuditRepository(reopened).record({
        actor: 'human',
        action: 'backup.restored',
        entity: 'database',
        entityId: validation.fileName,
        after: {
          restoredFrom: validation.fileName,
          safetyBackupFile: safetyBackup.fileName,
          migrationsApplied: applied.length,
        },
      });

      this.logger?.info(
        { restoredFrom: validation.fileName, safetyBackup: safetyBackup.fileName },
        'SQLite database restored safely',
      );

      return {
        restoredFrom: validation.fileName,
        safetyBackupFile: safetyBackup.fileName,
        migrationCount: applied.length,
        integrityOk: true,
      };
    } catch (err) {
      // Automatic safety rollback if swap failed after closing original DB
      if (closedOriginal && safetyBackup && fs.existsSync(safetyBackup.filePath)) {
        try {
          for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
            if (fs.existsSync(sidecar)) {
              fs.unlinkSync(sidecar);
            }
          }
          fs.copyFileSync(safetyBackup.filePath, dbPath);
          const recoveredDb = openDatabase({ dbPath });
          this.hooks.setCurrentDb(recoveredDb);
          closedOriginal = false;
        } catch (rollbackErr) {
          this.logger?.error({ rollbackErr }, 'Critical error during backup restore rollback');
        }
      }
      throw new Error(err instanceof Error ? err.message : 'Database restore failed.');
    } finally {
      this.inProgress = false;
      this.hooks.resumeBackgroundWork();
    }
  }
}
