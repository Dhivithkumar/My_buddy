import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseCreateCampaignInput,
  parseCreateServiceInput,
  parseCreateTemplateInput,
  parseUpdatePlaybookInput,
  parseUpdateProfileInput,
} from '../../src/shared/ipc-validation';

const SRC_ROOT = path.resolve(__dirname, '../../src');

describe('Phase 1 IPC validation and process isolation boundaries', () => {
  it('rejects malformed or unexpected-property Phase 1 IPC inputs', () => {
    expect(() =>
      parseCreateServiceInput({
        code: 'INVALID CODE WITH SPACES',
        name: 'Test',
        description: 'Desc',
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseCreateServiceInput({
        code: 'valid_code',
        name: 'Test',
        description: 'Desc',
        extraField: 'should-reject',
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseCreateCampaignInput({
        name: 'Missing locations',
        config: {
          locations: [],
          categoryCodes: ['dental'],
          serviceCodes: ['web'],
          targetCount: 50,
          websiteFilter: 'all',
          minScore: 50,
          contactRequirement: 'any',
        },
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseCreateTemplateInput({
        name: '',
        config: {
          locations: [{ country: 'India', state: '', city: 'Chennai' }],
          categoryCodes: ['dental'],
          serviceCodes: ['web'],
          targetCount: 50,
          websiteFilter: 'all',
          minScore: 50,
          contactRequirement: 'any',
        },
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseUpdatePlaybookInput({
        categoryCode: 'dental',
        rules: { invalid: true },
      }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseUpdateProfileInput({
        yourName: 'Alex',
        businessName: 'Studio',
        physicalAddress: 'Addr',
        email: 'bad-email',
      }),
    ).toThrow(/Invalid IPC payload/);
  });

  it('exposes only typed window.buddy namespaces in preload without generic invoke', () => {
    const preloadSource = fs.readFileSync(path.join(SRC_ROOT, 'preload/index.ts'), 'utf8');
    expect(preloadSource).toContain("contextBridge.exposeInMainWorld('buddy', buddyApi)");
    expect(preloadSource).not.toMatch(/better-sqlite3|node:fs|fs['"]/);
    expect(preloadSource).not.toMatch(/\(\s*channel\s*:/);
  });

  it('keeps renderer source free of Node.js, Electron main, or SQLite imports', () => {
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
      expect(content).not.toMatch(/from ['"](electron|better-sqlite3|node:)/);
    }
  });
});
