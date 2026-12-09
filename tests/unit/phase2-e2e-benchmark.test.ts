import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildOvertureParquetSql,
  loadAllPlaybooks,
  mapOvertureRowToCandidate,
  parseAndValidateCategories,
  parseDenylistDomains,
} from '../../src/core';
import { openDatabase } from '../../src/db/client';
import { inspectParquetSchema, queryLocalParquet, withDuckDb } from '../../src/db/duckdb';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { CampaignRepository } from '../../src/db/repo/campaign-repo';
import { DiscoveryRepository } from '../../src/db/repo/discovery-repo';
import { ExtractRepository } from '../../src/db/repo/extract-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { QuotaRepository } from '../../src/db/repo/quota-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { GlobalRateGovernor } from '../../src/worker/governor';
import { executeDiscoveryJob } from '../../src/worker/jobs/discovery-job';

const DATA_DIR = path.resolve(__dirname, '../../data');
const FIXTURES_DIR = path.resolve(__dirname, '../fixtures');
const CATEGORIES_JSON = fs.readFileSync(path.join(DATA_DIR, 'categories.json'), 'utf8');
const DENYLIST = parseDenylistDomains(
  fs.readFileSync(path.join(DATA_DIR, 'denylist-domains.txt'), 'utf8'),
);

function readWorkspacePlaybooks(): Record<string, string> {
  const dir = path.join(DATA_DIR, 'playbooks');
  const out: Record<string, string> = {};
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    out[file] = fs.readFileSync(path.join(dir, file), 'utf8');
  }
  return out;
}

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-e2e-bench-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 2 E2E acceptance & Tiruppur/Austin/Manchester Parquet benchmark', () => {
  it('runs a full 3-category Tiruppur discovery across Overture, Foursquare, and OSM fixtures with 0 duplicates on rerun', async () => {
    const dir = makeTempDir();
    const ovtParquet = path.join(dir, 'overture-india.parquet');
    const fsqParquet = path.join(dir, 'fsq-india.parquet');
    const db = openDatabase({ dbPath: path.join(dir, 'buddy.db') });

    try {
      runMigrations(db);

      // Build real local Overture and Foursquare Parquet extracts from recorded fixtures
      await withDuckDb({ memoryLimit: '1GB', threads: 4 }, async (runQuery) => {
        await runQuery(`
          COPY (
            SELECT * FROM (VALUES
              ('ovt-tiruppur-001', {'primary': 'Sri Murugan Dental Care Pvt. Ltd.'}, {'primary': 'dentist'}, 'dentist', ['https://www.srimurugandental.in/book'], ['+914212223344'], ['care@srimurugandental.in'], ['ig'], [{'freeform': '12 Avinashi Road', 'locality': 'Tiruppur', 'region': 'Tamil Nadu', 'postcode': '641602', 'country': 'IN'}], 0.94, 'in_the_continuation_of_operation', [{'dataset': 'OpenStreetMap', 'license': 'ODbL-1.0'}], {'xmin': 77.3405, 'xmax': 77.3415, 'ymin': 11.1080, 'ymax': 11.1090}),
              ('ovt-tiruppur-002', {'primary': 'Kovai Knit Exports'}, {'primary': 'clothing_manufacturer'}, 'clothing_manufacturer', ['https://kovaiknit.com'], ['+914212245566'], [], [], [{'freeform': '45 Kangeyam Road', 'locality': 'Tiruppur', 'region': 'Tamil Nadu', 'postcode': '641604', 'country': 'IN'}], 0.88, 'in_the_continuation_of_operation', [{'dataset': 'Meta', 'license': 'CDLA-Permissive-2.0'}], {'xmin': 77.3500, 'xmax': 77.3510, 'ymin': 11.1020, 'ymax': 11.1030})
            ) AS t(id, names, taxonomy, basic_category, websites, phones, emails, socials, addresses, confidence, operating_status, sources, bbox)
          ) TO '${ovtParquet.replace(/\\/g, '/')}' (FORMAT PARQUET)
        `);

        await runQuery(`
          COPY (
            SELECT * FROM (VALUES
              ('fsq-tp-101', 'Annapoorna Tiffin Center', 11.1085, 77.3411, '8 Kumaran Road', 'Tiruppur', 'Tamil Nadu', '641601', 'IN', '+91 421 220 1122', 'https://facebook.com/annapoornatiffin', NULL, 'annapoornatiffin', 'annapoorna_tp', NULL, ['South Indian Restaurant'], '2020-01-15', '2026-08-01', NULL),
              ('fsq-tp-closed', 'Old Diner Closed', 11.11, 77.34, 'Main Rd', 'Tiruppur', 'Tamil Nadu', '641601', 'IN', NULL, NULL, NULL, NULL, NULL, NULL, ['Restaurant'], '2020-01-01', '2025-05-01', '2025-06-01')
            ) AS t(fsq_place_id, name, latitude, longitude, address, locality, region, postcode, country, tel, website, email, facebook_id, instagram, twitter, fsq_category_labels, date_created, date_refreshed, date_closed)
          ) TO '${fsqParquet.replace(/\\/g, '/')}' (FORMAT PARQUET)
        `);
      });

      const serviceRepo = new ServiceRepository(db);
      const playbookRepo = new PlaybookRepository(db);
      const campaignRepo = new CampaignRepository(db);
      const extractRepo = new ExtractRepository(db);
      const discoveryRepo = new DiscoveryRepository(db);
      const businessRepo = new BusinessRepository(db);
      const quotaRepo = new QuotaRepository(db);

      quotaRepo.updateGovernorSettings({ nominatimContactEmail: 'ops@example.com' });

      extractRepo.upsertExtractState({
        sourceCode: 'overture',
        releaseVersion: '2026-11-18.0',
        regionKey: 'IN',
        localPath: ovtParquet,
        licenceMetadata: 'CDLA-Permissive-2.0 / per-record',
        status: 'ready',
        fileSizeBytes: fs.statSync(ovtParquet).size,
      });
      extractRepo.upsertExtractState({
        sourceCode: 'foursquare_os',
        releaseVersion: '2026-11-01',
        regionKey: 'IN',
        localPath: fsqParquet,
        licenceMetadata: 'Apache-2.0',
        status: 'ready',
        fileSizeBytes: fs.statSync(fsqParquet).size,
      });

      const svc = serviceRepo.create({
        code: 'smb_website',
        name: 'SMB Website',
        description: 'Responsive website build.',
        portfolioUrls: [],
        active: true,
      });

      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
      const bundle = loadAllPlaybooks(readWorkspacePlaybooks(), CATEGORIES_JSON, [svc]);
      playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));
      const playbooks = playbookRepo.list(categories, [svc]);

      const campaign = campaignRepo.create(
        {
          name: 'Tiruppur 3-Category E2E',
          config: {
            locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Tiruppur' }],
            categoryCodes: ['dental', 'restaurant', 'auto-workshop'],
            serviceCodes: ['smb_website'],
            targetCount: 100,
            websiteFilter: 'all',
            minScore: 50,
            contactRequirement: 'any',
          },
        },
        categories,
        playbooks,
        [svc],
      );

      const nominatimFixtures = JSON.parse(
        fs.readFileSync(path.join(FIXTURES_DIR, 'nominatim-tiruppur.json'), 'utf8'),
      ) as { single: unknown };
      const overpassFixture = JSON.parse(
        fs.readFileSync(path.join(FIXTURES_DIR, 'overpass-tiruppur.json'), 'utf8'),
      ) as unknown;

      const mockFetch = vi.fn(async (url: string | URL | Request) => {
        if (String(url).includes('nominatim')) {
          return new Response(JSON.stringify(nominatimFixtures.single), { status: 200 });
        }
        return new Response(JSON.stringify(overpassFixture), { status: 200 });
      });

      const governor = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: mockFetch as unknown as typeof fetch,
        sleepMs: async () => undefined,
      });

      const run1 = discoveryRepo.createRun(campaign.id, null);
      const res1 = await executeDiscoveryJob(
        { db, governor, categories, denylistDomains: DENYLIST },
        { campaignId: campaign.id, runId: run1.id },
        new AbortController().signal,
      );

      expect(res1.lastError).toBeNull();
      expect(res1.state).toBe('completed');
      const businesses = businessRepo.listBusinesses({ campaignId: campaign.id });
      // Sri Murugan Dental deduplicates across Overture + Overpass (same phone), Annapoorna (FSQ), Velan Auto (OSM) -> 3 unique businesses
      expect(businesses.length).toBeGreaterThanOrEqual(3);

      // Verify every business retains source refs and licence info
      for (const b of businesses) {
        const details = businessRepo.getBusinessDetails(b.id);
        expect(details?.sources.length).toBeGreaterThan(0);
        for (const src of details?.sources ?? []) {
          expect(src.sourceRef.length).toBeGreaterThan(0);
          expect((src.recordLicence ?? src.sourceLicence).length).toBeGreaterThan(0);
        }
      }

      // Rerun adds 0 duplicate businesses
      const run2 = discoveryRepo.createRun(campaign.id, null);
      await executeDiscoveryJob(
        { db, governor, categories, denylistDomains: DENYLIST },
        { campaignId: campaign.id, runId: run2.id },
        new AbortController().signal,
      );
      expect(businessRepo.listBusinesses({ campaignId: campaign.id })).toHaveLength(
        businesses.length,
      );
    } finally {
      db.close();
    }
  });

  it('queries local Parquet across Tiruppur, Austin, and Manchester with source licences in under 10 seconds', async () => {
    const dir = makeTempDir();
    const multiCityParquet = path.join(dir, 'overture-3cities.parquet');

    // Generate 1,500 rows across Tiruppur, Austin, and Manchester
    await withDuckDb({ memoryLimit: '1GB', threads: 4 }, async (runQuery) => {
      await runQuery(`
        COPY (
          SELECT
            'ovt-' || CAST(i AS VARCHAR) AS id,
            {'primary': CASE WHEN i % 3 = 0 THEN 'Tiruppur Dental ' WHEN i % 3 = 1 THEN 'Austin Tacos ' ELSE 'Manchester Motors ' END || CAST(i AS VARCHAR)} AS names,
            {'primary': CASE WHEN i % 3 = 0 THEN 'dentist' WHEN i % 3 = 1 THEN 'restaurant' ELSE 'auto_repair' END} AS taxonomy,
            CASE WHEN i % 3 = 0 THEN 'dentist' WHEN i % 3 = 1 THEN 'restaurant' ELSE 'auto_repair' END AS basic_category,
            ['https://biz' || CAST(i AS VARCHAR) || '.example.com'] AS websites,
            ['+15125550000'] AS phones,
            [] AS emails,
            [] AS socials,
            [{'freeform': 'Main St', 'locality': CASE WHEN i % 3 = 0 THEN 'Tiruppur' WHEN i % 3 = 1 THEN 'Austin' ELSE 'Manchester' END, 'region': 'Region', 'postcode': '00000', 'country': CASE WHEN i % 3 = 0 THEN 'IN' WHEN i % 3 = 1 THEN 'US' ELSE 'GB' END}] AS addresses,
            0.9 AS confidence,
            'in_the_continuation_of_operation' AS operating_status,
            [{'dataset': CASE WHEN i % 2 = 0 THEN 'OpenStreetMap' ELSE 'Meta' END, 'license': CASE WHEN i % 2 = 0 THEN 'ODbL-1.0' ELSE 'CDLA-Permissive-2.0' END}] AS sources,
            CASE
              WHEN i % 3 = 0 THEN {'xmin': 77.34, 'xmax': 77.35, 'ymin': 11.10, 'ymax': 11.11}
              WHEN i % 3 = 1 THEN {'xmin': -97.75, 'xmax': -97.74, 'ymin': 30.26, 'ymax': 30.27}
              ELSE {'xmin': -2.25, 'xmax': -2.24, 'ymin': 53.47, 'ymax': 53.48}
            END AS bbox
          FROM range(1500) t(i)
        ) TO '${multiCityParquet.replace(/\\/g, '/')}' (FORMAT PARQUET)
      `);
    });

    const cols = await inspectParquetSchema(multiCityParquet);
    const colSet = new Set(cols.map((c) => c.columnName));

    const cities = [
      {
        name: 'Tiruppur',
        bbox: { minLon: 77.28, maxLon: 77.42, minLat: 11.05, maxLat: 11.18 },
        category: 'dental',
      },
      {
        name: 'Austin',
        bbox: { minLon: -97.85, maxLon: -97.65, minLat: 30.2, maxLat: 30.35 },
        category: 'restaurant',
      },
      {
        name: 'Manchester',
        bbox: { minLon: -2.35, maxLon: -2.15, minLat: 53.42, maxLat: 53.54 },
        category: 'auto-workshop',
      },
    ];

    const startMs = Date.now();
    for (const city of cities) {
      const sql = buildOvertureParquetSql(
        multiCityParquet,
        {
          hasTaxonomy: colSet.has('taxonomy'),
          hasBasicCategory: colSet.has('basic_category'),
          hasLegacyCategories: colSet.has('categories'),
          hasEmails: colSet.has('emails'),
          hasSocials: colSet.has('socials'),
          hasOperatingStatus: colSet.has('operating_status'),
          hasSources: colSet.has('sources'),
          hasBbox: colSet.has('bbox'),
        },
        { bbox: city.bbox, categoryCodes: [city.category], limit: 200 },
      );
      const rows = await queryLocalParquet(multiCityParquet, sql.sql, sql.params);
      expect(rows).toHaveLength(200);
      for (const r of rows) {
        const candidate = mapOvertureRowToCandidate(r, city.category);
        expect(candidate?.recordLicence).toMatch(/ODbL-1\.0|CDLA-Permissive-2\.0/);
      }
    }
    const elapsedMs = Date.now() - startMs;
    console.info(`[Benchmark] 3-city local Parquet query (Tiruppur/Austin/Manchester): ${elapsedMs} ms`);
    expect(elapsedMs).toBeLessThan(10_000);
  });
});
