import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { Phase7EvidenceRepository } from '../../src/db/repo/phase7-evidence-repo';
import {
  parseDeleteScreenshotArtifactInput,
  parseGenerateMultichannelDraftInput,
  parseOllamaSettingsUpdateInput,
  parsePsiSettingsUpdateInput,
  parseReadArtifactDataUrlInput,
  parseRunJsRenderForBusinessInput,
  parseRunPsiForBusinessInput,
  parseUpdateLocalMultichannelDraftInput,
} from '../../src/shared/ipc-validation';

const tempDirs: string[] = [];

function createTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-p7-sec-'));
  tempDirs.push(dir);
  const db = openDatabase({ dbPath: path.join(dir, 'test.db') });
  runMigrations(db);
  return { dir, db };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 7 Zod IPC validation & path boundary security', () => {
  it('rejects strict schema violations and malformed Phase 7 IPC payloads', () => {
    expect(() =>
      parseRunPsiForBusinessInput({ businessId: 'b1', unexpectedKey: true }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseRunJsRenderForBusinessInput({ businessId: '' }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseDeleteScreenshotArtifactInput({ evidenceId: '  ' }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseReadArtifactDataUrlInput({ kind: 'invalid', id: 'abc' }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseGenerateMultichannelDraftInput({ businessId: 'b1', channel: 'sms' }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseUpdateLocalMultichannelDraftInput({ draftId: 'd1', body: '' }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseOllamaSettingsUpdateInput({ enabled: 'yes', endpoint: 'http://127.0.0.1:11434' }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parsePsiSettingsUpdateInput({ autoRunOnOfficialSite: true, extra: 1 }),
    ).toThrow(/Invalid IPC payload/);
  });

  it('refuses screenshot deletion outside managed application artifacts directory (path traversal)', () => {
    const { dir, db } = createTempEnv();
    try {
      const bizRepo = new BusinessRepository(db);
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, status, do_not_contact, created_at, updated_at)
         VALUES ('biz_trav', 'Traversal Test', 'traversal test', 'shop', 'Pune', 'IN', 'discovered', 0, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
      ).run();
      const biz = bizRepo.getById('biz_trav')!;

      const allowedRoot = path.join(dir, 'artifacts', 'screenshots');
      fs.mkdirSync(allowedRoot, { recursive: true });
      const sensitiveFile = path.join(dir, 'secret-outside.jpg');
      fs.writeFileSync(sensitiveFile, 'do-not-delete');

      const evRepo = new EvidenceRepository(db);
      const ev = evRepo.append({
        businessId: biz.id,
        kind: 'screenshot',
        url: 'https://test.example',
        observedAt: '2026-11-27T10:00:00.000Z',
        artifactPath: path.join(allowedRoot, '..', '..', 'secret-outside.jpg'),
        value: { mimeType: 'image/jpeg' },
        collectorVersion: '0.3.0',
      });

      const phase7Repo = new Phase7EvidenceRepository(db);
      expect(() =>
        phase7Repo.deleteScreenshotArtifact({
          evidenceId: ev.id,
          allowedArtifactsRoot: allowedRoot,
        }),
      ).toThrow(/outside managed application directory/i);

      expect(fs.existsSync(sensitiveFile)).toBe(true);
    } finally {
      db.close();
    }
  });
});
