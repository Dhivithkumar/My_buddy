import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/client';
import { runMigrations } from '../../../src/db/migrate';
import { DailyRunRepository } from '../../../src/db/repo/daily-run-repo';
import { MarketRepository } from '../../../src/db/repo/market-repo';
import type { CategoryDefinition } from '../../../src/shared/schemas';

const CATEGORIES: CategoryDefinition[] = [
  {
    code: 'dental',
    name: 'Dental Clinics',
    description: 'Dental',
    active: true,
    osmTags: ['amenity=dentist'],
  },
];

describe('Phase 6b Strict First-Ever Discovery Freshness Accounting', () => {
  it('never counts pre-existing or duplicate businesses as fresh even if previously unqualified', () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    try {
      const marketRepo = new MarketRepository(db);
      const cell = marketRepo.createCell(
        { countryCode: 'IN', city: 'Bengaluru', categoryCode: 'dental' },
        CATEGORIES,
      );

      // Insert pre-existing business predating today's daily run
      db.prepare(
        `INSERT INTO business (
          id, display_name, name_norm, category_code, city, country_code,
          status, do_not_contact, created_at, updated_at
        ) VALUES ('biz_old', 'Old Clinic', 'old clinic', 'dental', 'Bengaluru', 'IN',
                  'Discovered', 0, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z')`,
      ).run();

      const dailyRepo = new DailyRunRepository(db);
      const { run } = dailyRepo.createOrResumeRun({
        runDateLocal: '2026-11-27',
        triggerSource: 'manual',
      });

      // Attempt to record pre-existing business as qualified with isFresh=false -> must coerce to duplicate_skipped
      dailyRepo.recordLeadOutcome({
        dailyRunId: run.id,
        businessId: 'biz_old',
        marketCellId: cell.id,
        isFresh: false,
        qualificationStatus: 'qualified',
      });

      // Fresh qualified business discovered today
      db.prepare(
        `INSERT INTO business (
          id, display_name, name_norm, category_code, city, country_code,
          status, do_not_contact, created_at, updated_at
        ) VALUES ('biz_new', 'Fresh Clinic', 'fresh clinic', 'dental', 'Bengaluru', 'IN',
                  'Discovered', 0, '2026-11-27T12:00:00.000Z', '2026-11-27T12:00:00.000Z')`,
      ).run();
      dailyRepo.recordLeadOutcome({
        dailyRunId: run.id,
        businessId: 'biz_new',
        marketCellId: cell.id,
        isFresh: true,
        qualificationStatus: 'qualified',
      });

      const updated = dailyRepo.getRunById(run.id)!;
      expect(updated.freshDiscoveredCount).toBe(1);
      expect(updated.freshQualifiedCount).toBe(1);
      expect(updated.duplicatesSkippedCount).toBe(1);
    } finally {
      db.close();
    }
  });
});
