import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveHardwareThrottleProfile } from '../../core/memory-policy';
import type { SqliteDatabase } from '../../db/client';
import { exportParquetExtractAtomic } from '../../db/duckdb';
import { ExtractRepository, type ExtractSourceCode } from '../../db/repo/extract-repo';

export interface ExtractRefreshPayload {
  sourceCode: ExtractSourceCode;
  releaseVersion: string;
  regionKey: string;
  sourceParquetUrl: string;
  extractsDir: string;
  licenceMetadata: string;
  bbox?: {
    minLon: number;
    minLat: number;
    maxLon: number;
    maxLat: number;
  };
  onBatteryPower?: boolean;
}

const BYTES_PER_MB = 1024 * 1024;
const MIN_FREE_RAM_FOR_EXTRACT_MB = 3072;

export async function executeExtractRefreshJob(
  db: SqliteDatabase,
  payload: ExtractRefreshPayload,
): Promise<{ extractId: string; fileSizeBytes: number; evictedCount: number }> {
  const extractRepo = new ExtractRepository(db);

  if (payload.onBatteryPower) {
    throw new Error(
      'Extract refresh paused: plug into AC power before running large dataset extracts.',
    );
  }

  const freeRamMB = Math.round(os.freemem() / BYTES_PER_MB);
  if (freeRamMB < MIN_FREE_RAM_FOR_EXTRACT_MB) {
    throw new Error(
      `Insufficient free RAM (${freeRamMB} MB) for dataset extract; at least ${MIN_FREE_RAM_FOR_EXTRACT_MB} MB is required.`,
    );
  }

  const safeRegion = payload.regionKey.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeRelease = payload.releaseVersion.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const localPath = path.join(
    payload.extractsDir,
    payload.sourceCode,
    safeRelease,
    `${safeRegion}.parquet`,
  );

  // Skip redundant download if this exact release + region is already ready on disk
  const existingReady = extractRepo.findReadyExtract(payload.sourceCode, payload.regionKey);
  if (
    existingReady &&
    existingReady.releaseVersion === payload.releaseVersion &&
    fs.existsSync(existingReady.localPath)
  ) {
    return {
      extractId: existingReady.id,
      fileSizeBytes: existingReady.fileSizeBytes,
      evictedCount: 0,
    };
  }

  const pending = extractRepo.upsertExtractState({
    sourceCode: payload.sourceCode,
    releaseVersion: payload.releaseVersion,
    regionKey: payload.regionKey,
    localPath,
    licenceMetadata: payload.licenceMetadata,
    status: 'pending',
  });

  try {
    const isRemote =
      payload.sourceParquetUrl.startsWith('http://') ||
      payload.sourceParquetUrl.startsWith('https://') ||
      payload.sourceParquetUrl.startsWith('s3://') ||
      payload.sourceParquetUrl.startsWith('hf://');

    const params: Array<string | number> = [payload.sourceParquetUrl];
    let whereSql = '';

    if (payload.bbox) {
      if (payload.sourceCode === 'overture') {
        const p1 = params.push(payload.bbox.minLon);
        const p2 = params.push(payload.bbox.maxLon);
        const p3 = params.push(payload.bbox.minLat);
        const p4 = params.push(payload.bbox.maxLat);
        whereSql = `WHERE bbox.xmin >= $${p1} AND bbox.xmax <= $${p2} AND bbox.ymin >= $${p3} AND bbox.ymax <= $${p4}`;
      } else {
        const p1 = params.push(payload.bbox.minLat);
        const p2 = params.push(payload.bbox.maxLat);
        const p3 = params.push(payload.bbox.minLon);
        const p4 = params.push(payload.bbox.maxLon);
        whereSql = `WHERE latitude >= $${p1} AND latitude <= $${p2} AND longitude >= $${p3} AND longitude <= $${p4}`;
      }
    }

    const throttle = resolveHardwareThrottleProfile({
      freeSystemMB: freeRamMB,
      onBatteryPower: Boolean(payload.onBatteryPower),
    });
    const selectSql = `SELECT * FROM read_parquet($1) ${whereSql}`;
    const { fileSizeBytes } = await exportParquetExtractAtomic(localPath, selectSql, params, {
      memoryLimit: throttle.duckdbMemoryLimit,
      threads: throttle.duckdbThreads,
      enableHttpfs: isRemote,
    });

    const readyRecord = extractRepo.upsertExtractState({
      sourceCode: payload.sourceCode,
      releaseVersion: payload.releaseVersion,
      regionKey: payload.regionKey,
      localPath,
      licenceMetadata: payload.licenceMetadata,
      status: 'ready',
      fileSizeBytes,
    });

    const evictedCount = extractRepo.evictOldExtracts(payload.sourceCode, 3);
    return {
      extractId: readyRecord.id,
      fileSizeBytes,
      evictedCount,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    extractRepo.markFailed(pending.id, message);
    throw err;
  }
}
