import { describe, expect, it } from 'vitest';
import { selectNextMarketRotationQueue } from '../../../src/core/markets/rotation';
import { openDatabase } from '../../../src/db/client';
import { runMigrations } from '../../../src/db/migrate';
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
  {
    code: 'salon',
    name: 'Salons',
    description: 'Salons',
    active: true,
    osmTags: ['shop=hairdresser'],
  },
];

describe('Phase 6b Market Rotation Persistence & Eligibility', () => {
  it('selects markets deterministically, persists cursor across restarts, and skips disabled/excluded cells', () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    try {
      const repo1 = new MarketRepository(db);
      const c1 = repo1.createCell({ countryCode: 'IN', city: 'Bengaluru', categoryCode: 'dental' }, CATEGORIES);
      const c2 = repo1.createCell({ countryCode: 'IN', city: 'Chennai', categoryCode: 'salon' }, CATEGORIES);
      const c3 = repo1.createCell({ countryCode: 'DE', city: 'Berlin', categoryCode: 'dental' }, CATEGORIES);
      const c4 = repo1.createCell({ countryCode: 'US', city: 'Austin', categoryCode: 'dental' }, CATEGORIES);
      repo1.setCellEnabled(c2.id, false);

      // Cycle 1: selects c1 then c4; skips c2 (disabled) and c3 (DE excluded)
      const plan1 = selectNextMarketRotationQueue(repo1.listCells(), repo1.getRotationState(), {
        categories: CATEGORIES,
      });
      expect(plan1.orderedQueue.map((c) => c.id)).toEqual([c1.id, c4.id]);
      expect(plan1.skipped.map((s) => ({ id: s.cell.id, reason: s.skipReason }))).toEqual([
        { id: c2.id, reason: 'disabled' },
        { id: c3.id, reason: 'country_excluded (DE)' },
      ]);

      // Advance cursor past c1 (Bengaluru)
      repo1.advanceRotationCursor(c1, false);

      // Simulate app restart with fresh repository instance on same SQLite DB
      const repo2 = new MarketRepository(db);
      const plan2 = selectNextMarketRotationQueue(repo2.listCells(), repo2.getRotationState(), {
        categories: CATEGORIES,
      });
      // Next run starts with Austin (c4) BEFORE wrapping back to Bengaluru (c1)
      expect(plan2.orderedQueue.map((c) => c.id)).toEqual([c4.id, c1.id]);

      // Reorder puts US first, IN second; advances cleanly
      const reordered = repo2.reorderCells([c4.id, c1.id, c2.id, c3.id]);
      expect(reordered[0]?.id).toBe(c4.id);
      expect(reordered[0]?.sortOrder).toBe(1);
    } finally {
      db.close();
    }
  });
});
