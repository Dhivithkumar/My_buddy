import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { SettingRepository } from '../../src/db/repo/setting-repo';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-prof-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'test.db');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('SettingRepository (Profile Settings)', () => {
  it('saves profile settings and reloads them across database restart', () => {
    const dbPath = createTempDbPath();
    const db1 = openDatabase({ dbPath });
    try {
      runMigrations(db1);
      const repo1 = new SettingRepository(db1);
      expect(repo1.getProfile()).toBeNull();

      const saved = repo1.updateProfile({
        yourName: 'Dhivith Kumar',
        businessName: 'My Buddy Digital',
        physicalAddress: '123 Anna Salai, Chennai, TN 600002',
        phone: '+91 98765 43210',
        email: 'hello@example.com',
        emailSignature: 'Best regards,\nDhivith',
      });
      expect(saved.businessName).toBe('My Buddy Digital');
    } finally {
      db1.close();
    }

    const db2 = openDatabase({ dbPath });
    try {
      runMigrations(db2);
      const repo2 = new SettingRepository(db2);
      const reloaded = repo2.getProfile();
      expect(reloaded).toMatchObject({
        yourName: 'Dhivith Kumar',
        businessName: 'My Buddy Digital',
        physicalAddress: '123 Anna Salai, Chennai, TN 600002',
        phone: '+91 98765 43210',
        email: 'hello@example.com',
        emailSignature: 'Best regards,\nDhivith',
        writingTone: 'consultative',
        defaultLanguage: 'en',
        writingStyleSamples: [],
      });
    } finally {
      db2.close();
    }
  });

  it('rejects malformed profile inputs (missing required fields, invalid phone/email)', () => {
    const db = openDatabase({ dbPath: createTempDbPath() });
    try {
      runMigrations(db);
      const repo = new SettingRepository(db);

      expect(() =>
        repo.updateProfile({
          yourName: '',
          businessName: 'Studio',
          physicalAddress: 'Addr',
        }),
      ).toThrow();

      expect(() =>
        repo.updateProfile({
          yourName: 'Name',
          businessName: 'Studio',
          physicalAddress: 'Addr',
          email: 'not-an-email',
        }),
      ).toThrow();

      expect(() =>
        repo.updateProfile({
          yourName: 'Name',
          businessName: 'Studio',
          physicalAddress: 'Addr',
          phone: 'abc-invalid!',
        }),
      ).toThrow();
    } finally {
      db.close();
    }
  });
});
