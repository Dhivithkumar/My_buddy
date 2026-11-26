import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { ServiceRepository } from '../../src/db/repo/service-repo';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-svc-test-'));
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

describe('ServiceRepository', () => {
  it('creates, updates, and toggles active status while allowing optional priceFrom', () => {
    const db = openDatabase({ dbPath: createTempDbPath() });
    try {
      runMigrations(db);
      const repo = new ServiceRepository(db);

      const created = repo.create({
        code: 'WEB_REDESIGN',
        name: 'Website Redesign',
        description: 'Responsive mobile website refresh.',
        priceFrom: null,
        portfolioUrls: ['https://example.com/portfolio/1'],
        active: true,
      });

      expect(created.code).toBe('web_redesign');
      expect(created.priceFrom).toBeNull();
      expect(created.active).toBe(true);

      const updated = repo.update({
        id: created.id,
        code: 'web_redesign',
        name: 'Website Redesign Pro',
        description: 'Updated description',
        priceFrom: 25000,
        portfolioUrls: ['https://example.com/portfolio/1', 'https://example.com/portfolio/2'],
        active: true,
      });
      expect(updated.name).toBe('Website Redesign Pro');
      expect(updated.priceFrom).toBe(25000);
      expect(updated.portfolioUrls).toHaveLength(2);

      const deactivated = repo.setActive(created.id, false);
      expect(deactivated.active).toBe(false);

      const reactivated = repo.setActive(created.id, true);
      expect(reactivated.active).toBe(true);
    } finally {
      db.close();
    }
  });

  it('rejects duplicate service codes and invalid portfolio URLs', () => {
    const db = openDatabase({ dbPath: createTempDbPath() });
    try {
      runMigrations(db);
      const repo = new ServiceRepository(db);

      repo.create({
        code: 'booking_setup',
        name: 'Online Booking Setup',
        description: 'Appointment form integration.',
        portfolioUrls: [],
        active: true,
      });

      expect(() =>
        repo.create({
          code: 'BOOKING_SETUP',
          name: 'Duplicate Code',
          description: 'Should fail.',
          portfolioUrls: [],
          active: true,
        }),
      ).toThrow(/already exists/i);

      expect(() =>
        repo.create({
          code: 'bad_url_svc',
          name: 'Bad URL Service',
          description: 'Has bad url',
          portfolioUrls: ['javascript:alert(1)'],
          active: true,
        }),
      ).toThrow();
    } finally {
      db.close();
    }
  });
});
