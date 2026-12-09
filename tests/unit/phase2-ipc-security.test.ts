import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseConfirmMergeInput,
  parseGovernorSettingsInput,
  parseManualBusinessInput,
  parseSaveManualAreaInput,
} from '../../src/shared/ipc-validation';

const SRC_ROOT = path.resolve(__dirname, '../../src');

describe('Phase 2 IPC validation and DuckDB/SQLite isolation', () => {
  it('rejects malformed or unexpected-property Phase 2 IPC inputs', () => {
    expect(() =>
      parseManualBusinessInput({
        displayName: 'Clinic',
        categoryCode: 'dental',
        lat: 11.1,
        lon: null,
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseConfirmMergeInput({
        winnerBusinessId: 'id-1',
        loserBusinessId: 'id-2',
        unexpected: true,
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseSaveManualAreaInput({
        country: 'IN',
        city: 'Tiruppur',
        displayName: 'Tiruppur',
        minLon: 77,
        minLat: 11,
        maxLon: 78,
        maxLat: 12,
        extra: 'bad',
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseGovernorSettingsInput({
        nominatimContactEmail: 'not-an-email',
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseGovernorSettingsInput({
        overpassMinIntervalMs: 500, // below 5000ms policy floor
      }),
    ).toThrow(/Invalid IPC payload/);
  });

  it('keeps renderer source free of DuckDB, SQLite, Node.js, and Electron imports', () => {
    const rendererFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
          rendererFiles.push(full);
        }
      }
    };
    walk(path.join(SRC_ROOT, 'renderer'));

    for (const file of rendererFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/from ['"](electron|better-sqlite3|@duckdb\/node-api|node:)/);
    }
  });
});
