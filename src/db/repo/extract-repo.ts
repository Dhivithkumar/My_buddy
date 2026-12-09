import fs from 'node:fs';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type {
  DatasetExtractRecord,
  ExtractSourceCode,
  ExtractStatus,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';

export type { DatasetExtractRecord, ExtractSourceCode, ExtractStatus };

interface ExtractRow {
  id: string;
  source_code: ExtractSourceCode;
  release_version: string;
  region_key: string;
  local_path: string;
  file_size_bytes: number;
  checksum: string | null;
  licence_metadata: string;
  status: ExtractStatus;
  last_refresh_attempt: string | null;
  last_error: string | null;
  downloaded_at: string | null;
  last_used_at: string | null;
}

function mapExtractRow(row: ExtractRow): DatasetExtractRecord {
  return {
    id: row.id,
    sourceCode: row.source_code,
    releaseVersion: row.release_version,
    regionKey: row.region_key,
    localPath: row.local_path,
    fileSizeBytes: row.file_size_bytes,
    checksum: row.checksum,
    licenceMetadata: row.licence_metadata,
    status: row.status,
    lastRefreshAttempt: row.last_refresh_attempt,
    lastError: row.last_error,
    downloadedAt: row.downloaded_at,
    lastUsedAt: row.last_used_at,
  };
}

export class ExtractRepository {
  constructor(private readonly db: SqliteDatabase) {}

  listExtracts(): DatasetExtractRecord[] {
    const rows = this.db
      .prepare<[], ExtractRow>(
        'SELECT * FROM dataset_extract ORDER BY source_code ASC, downloaded_at DESC, last_refresh_attempt DESC',
      )
      .all();
    return rows.map(mapExtractRow);
  }

  findReadyExtract(
    sourceCode: ExtractSourceCode,
    regionKey?: string,
  ): DatasetExtractRecord | null {
    const row = regionKey
      ? this.db
          .prepare<[string, string], ExtractRow>(
            `SELECT * FROM dataset_extract
             WHERE source_code = ? AND region_key = ? AND status = 'ready'
             ORDER BY downloaded_at DESC LIMIT 1`,
          )
          .get(sourceCode, regionKey)
      : this.db
          .prepare<[string], ExtractRow>(
            `SELECT * FROM dataset_extract
             WHERE source_code = ? AND status = 'ready'
             ORDER BY last_used_at DESC, downloaded_at DESC LIMIT 1`,
          )
          .get(sourceCode);

    if (!row) {
      return null;
    }

    if (!fs.existsSync(row.local_path)) {
      this.markFailed(row.id, 'Local Parquet extract file is missing on disk');
      return null;
    }

    const now = nowIsoUtc();
    this.db
      .prepare('UPDATE dataset_extract SET last_used_at = ? WHERE id = ?')
      .run(now, row.id);

    return mapExtractRow({ ...row, last_used_at: now });
  }

  upsertExtractState(input: {
    sourceCode: ExtractSourceCode;
    releaseVersion: string;
    regionKey: string;
    localPath: string;
    licenceMetadata: string;
    status: ExtractStatus;
    fileSizeBytes?: number;
    checksum?: string | null;
    lastError?: string | null;
  }): DatasetExtractRecord {
    const now = nowIsoUtc();
    const id = newUlid();
    const downloadedAt = input.status === 'ready' ? now : null;
    const lastUsedAt = input.status === 'ready' ? now : null;

    this.db
      .prepare(
        `INSERT INTO dataset_extract (
          id, source_code, release_version, region_key, local_path, file_size_bytes,
          checksum, licence_metadata, status, last_refresh_attempt, last_error, downloaded_at, last_used_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_code, release_version, region_key) DO UPDATE SET
          local_path = excluded.local_path,
          file_size_bytes = excluded.file_size_bytes,
          checksum = excluded.checksum,
          licence_metadata = excluded.licence_metadata,
          status = excluded.status,
          last_refresh_attempt = excluded.last_refresh_attempt,
          last_error = excluded.last_error,
          downloaded_at = COALESCE(excluded.downloaded_at, dataset_extract.downloaded_at),
          last_used_at = COALESCE(excluded.last_used_at, dataset_extract.last_used_at)`,
      )
      .run(
        id,
        input.sourceCode,
        input.releaseVersion,
        input.regionKey,
        input.localPath,
        input.fileSizeBytes ?? 0,
        input.checksum ?? null,
        input.licenceMetadata,
        input.status,
        now,
        input.lastError ?? null,
        downloadedAt,
        lastUsedAt,
      );

    const row = this.db
      .prepare<[string, string, string], ExtractRow>(
        `SELECT * FROM dataset_extract WHERE source_code = ? AND release_version = ? AND region_key = ?`,
      )
      .get(input.sourceCode, input.releaseVersion, input.regionKey);

    if (!row) {
      throw new Error('Failed to load dataset extract record');
    }

    return mapExtractRow(row);
  }

  markFailed(id: string, errorMessage: string): void {
    this.db
      .prepare(
        `UPDATE dataset_extract
         SET status = 'failed', last_refresh_attempt = ?, last_error = ?
         WHERE id = ?`,
      )
      .run(nowIsoUtc(), errorMessage, id);
  }

  /**
   * Blueprint v2 resource rule: retain at most 3 local country/region extracts
   * per source and evict older cached Parquet files.
   */
  evictOldExtracts(sourceCode: ExtractSourceCode, maxKeep = 3): number {
    const readyRows = this.db
      .prepare<[string], ExtractRow>(
        `SELECT * FROM dataset_extract
         WHERE source_code = ? AND status = 'ready'
         ORDER BY COALESCE(last_used_at, downloaded_at) DESC`,
      )
      .all(sourceCode);

    if (readyRows.length <= maxKeep) {
      return 0;
    }

    const toEvict = readyRows.slice(maxKeep);
    for (const row of toEvict) {
      if (fs.existsSync(row.local_path)) {
        fs.rmSync(row.local_path, { force: true });
      }
      this.db
        .prepare(`UPDATE dataset_extract SET status = 'evicted', file_size_bytes = 0 WHERE id = ?`)
        .run(row.id);
    }

    return toEvict.length;
  }
}
