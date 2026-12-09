import { nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../client';

interface AppSecretRow {
  key: string;
  encrypted_blob: Buffer;
  updated_at: string;
}

/**
 * Stores ONLY Electron safeStorage DPAPI ciphertext BLOBs in SQLite `app_secret`.
 * Never stores plaintext secrets and never exposes encrypted blobs outside main process.
 */
export class SecretRepository {
  constructor(private readonly db: SqliteDatabase) {}

  has(key: string): boolean {
    const row = this.db
      .prepare<[string], { count: number }>('SELECT COUNT(*) as count FROM app_secret WHERE key = ?')
      .get(key);
    return (row?.count ?? 0) > 0;
  }

  getBlob(key: string): { blob: Buffer; updatedAt: string } | null {
    const row = this.db
      .prepare<[string], AppSecretRow>(
        'SELECT key, encrypted_blob, updated_at FROM app_secret WHERE key = ?',
      )
      .get(key);
    if (!row) {
      return null;
    }
    return {
      blob: Buffer.from(row.encrypted_blob),
      updatedAt: row.updated_at,
    };
  }

  setBlob(key: string, encryptedBlob: Buffer): void {
    const now = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO app_secret (key, encrypted_blob, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           encrypted_blob = excluded.encrypted_blob,
           updated_at = excluded.updated_at`,
      )
      .run(key, encryptedBlob, now);
  }

  delete(key: string): void {
    this.db.prepare('DELETE FROM app_secret WHERE key = ?').run(key);
  }
}
