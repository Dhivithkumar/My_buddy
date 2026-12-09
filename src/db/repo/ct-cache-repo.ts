import { nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../client';

interface CtCacheRow {
  query_key: string;
  response_json: string;
  fetched_at: string;
  expires_at: string;
}

const DEFAULT_CT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class CtCacheRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getValid(queryKey: string, nowIso = nowIsoUtc()): string | null {
    const normalizedKey = queryKey.trim().toLowerCase();
    const row = this.db
      .prepare<[string], CtCacheRow>('SELECT * FROM ct_cache WHERE query_key = ?')
      .get(normalizedKey);
    if (!row) {
      return null;
    }
    if (row.expires_at <= nowIso) {
      return null;
    }
    return row.response_json;
  }

  save(queryKey: string, responseJson: string, ttlMs = DEFAULT_CT_TTL_MS, nowIso = nowIsoUtc()): void {
    const normalizedKey = queryKey.trim().toLowerCase();
    const expiresAt = new Date(Date.parse(nowIso) + ttlMs).toISOString();
    this.db
      .prepare(
        `INSERT INTO ct_cache (query_key, response_json, fetched_at, expires_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(query_key) DO UPDATE SET
           response_json = excluded.response_json,
           fetched_at = excluded.fetched_at,
           expires_at = excluded.expires_at`,
      )
      .run(normalizedKey, responseJson, nowIso, expiresAt);
  }
}
