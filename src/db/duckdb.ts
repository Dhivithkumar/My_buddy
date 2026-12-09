import fs from 'node:fs';
import path from 'node:path';
import {
  DuckDBDecimalValue,
  DuckDBInstance,
  DuckDBListValue,
  DuckDBMapValue,
  DuckDBStructValue,
  type DuckDBValue,
} from '@duckdb/node-api';

export interface DuckDbConfig {
  memoryLimit?: string;
  threads?: number;
  enableHttpfs?: boolean;
  extensionDirectory?: string;
}

export interface ParquetColumnInfo {
  columnName: string;
  columnType: string;
}

function toPlainJsValue(value: DuckDBValue): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'bigint') {
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : value.toString();
  }
  if (value instanceof DuckDBDecimalValue) {
    return value.toDouble();
  }
  if (value instanceof DuckDBListValue) {
    return value.items.map((item) => toPlainJsValue(item));
  }
  if (value instanceof DuckDBStructValue) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value.entries)) {
      out[k] = toPlainJsValue(v);
    }
    return out;
  }
  if (value instanceof DuckDBMapValue) {
    const out: Record<string, unknown> = {};
    for (const entry of value.entries) {
      out[String(toPlainJsValue(entry.key))] = toPlainJsValue(entry.value);
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toPlainJsValue(item as DuckDBValue));
  }
  if (typeof value === 'object') {
    if ('items' in value && Array.isArray((value as { items: unknown }).items)) {
      return (value as { items: DuckDBValue[] }).items.map((item) => toPlainJsValue(item));
    }
    if (
      'entries' in value &&
      typeof (value as { entries: unknown }).entries === 'object' &&
      !Array.isArray((value as { entries: unknown }).entries)
    ) {
      const entries = (value as { entries: Record<string, DuckDBValue> }).entries;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(entries)) {
        out[k] = toPlainJsValue(v);
      }
      return out;
    }
    if (
      'width' in value &&
      'scale' in value &&
      'value' in value &&
      typeof (value as { value: unknown }).value === 'bigint'
    ) {
      const dec = value as { value: bigint; scale: number };
      return Number(dec.value) / Math.pow(10, dec.scale);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as object)) {
      out[k] = toPlainJsValue(v as DuckDBValue);
    }
    return out;
  }
  return value;
}

function normalizeSqlParams(params: ReadonlyArray<string | number>): Array<string | number> {
  return params.map((p) => {
    if (typeof p === 'number' && !Number.isFinite(p)) {
      throw new Error('DuckDB query parameter must be finite');
    }
    return p;
  });
}

/**
 * Executes a scoped, resource-bounded DuckDB task and guarantees the connection
 * and in-memory DuckDB instance are closed afterwards.
 */
export async function withDuckDb<T>(
  config: DuckDbConfig,
  fn: (runQuery: (sql: string, params?: Array<string | number>) => Promise<Record<string, unknown>[]>) => Promise<T>,
): Promise<T> {
  const memoryLimit = config.memoryLimit ?? '1GB';
  const threads = Math.max(1, Math.min(4, config.threads ?? 4));
  if (!/^[0-9]+(MB|GB)$/i.test(memoryLimit)) {
    throw new Error(`Invalid DuckDB memory limit: ${memoryLimit}`);
  }

  const instance = await DuckDBInstance.create(':memory:');
  const connection = await instance.connect();

  try {
    await connection.run(`SET memory_limit = '${memoryLimit}';`);
    await connection.run(`SET threads = ${threads};`);

    if (config.extensionDirectory) {
      fs.mkdirSync(config.extensionDirectory, { recursive: true });
      await connection.run(
        `SET extension_directory = '${config.extensionDirectory.replace(/'/g, "''")}';`,
      );
    }

    if (config.enableHttpfs) {
      await connection.run('INSTALL httpfs; LOAD httpfs;');
    }

    const runQuery = async (
      sql: string,
      params: Array<string | number> = [],
    ): Promise<Record<string, unknown>[]> => {
      const safeParams = normalizeSqlParams(params);
      const reader =
        safeParams.length > 0
          ? await connection.runAndReadAll(sql, safeParams)
          : await connection.runAndReadAll(sql);
      const rawRows = reader.getRowObjects();
      return rawRows.map((row) => {
        const plain: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(row)) {
          plain[key] = toPlainJsValue(val);
        }
        return plain;
      });
    };

    return await fn(runQuery);
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

export async function inspectParquetSchema(
  parquetPath: string,
  config: DuckDbConfig = {},
): Promise<ParquetColumnInfo[]> {
  return withDuckDb(config, async (runQuery) => {
    const rows = await runQuery('DESCRIBE SELECT * FROM read_parquet($1)', [parquetPath]);
    return rows.map((row) => ({
      columnName: String(row.column_name ?? ''),
      columnType: String(row.column_type ?? ''),
    }));
  });
}

export async function queryLocalParquet(
  parquetPath: string,
  sql: string,
  params: Array<string | number>,
  config: DuckDbConfig = {},
): Promise<Record<string, unknown>[]> {
  if (!parquetPath.includes('*') && !fs.existsSync(parquetPath)) {
    throw new Error(`Parquet file not found: ${path.basename(parquetPath)}`);
  }
  return withDuckDb(config, (runQuery) => runQuery(sql, params));
}

/**
 * Safely writes a filtered Parquet subset to a temporary `.part` file and renames
 * atomically so interrupted extractions never corrupt cached local extracts.
 */
export async function exportParquetExtractAtomic(
  targetPath: string,
  selectSql: string,
  params: Array<string | number>,
  config: DuckDbConfig = {},
): Promise<{ fileSizeBytes: number }> {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${targetPath}.${process.pid}.part`;

  try {
    await withDuckDb(config, async (runQuery) => {
      const copySql = `COPY (${selectSql}) TO '${tempPath.replace(/'/g, "''")}' (FORMAT PARQUET)`;
      await runQuery(copySql, params);
    });

    if (!fs.existsSync(tempPath)) {
      throw new Error('DuckDB extraction completed without producing an output file');
    }
    fs.renameSync(tempPath, targetPath);
    const stat = fs.statSync(targetPath);
    return { fileSizeBytes: stat.size };
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      fs.rmSync(tempPath, { force: true });
    }
    throw err;
  }
}
