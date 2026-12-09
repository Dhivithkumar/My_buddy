import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFoursquareParquetSql,
  buildOvertureParquetSql,
  loadAllPlaybooks,
  parseAndValidateCategories,
  parseDenylistDomains,
} from '../../src/core';
import { validateCampaignMvpBounds } from '../../src/core/campaigns/campaign-rules';
import { openDatabase } from '../../src/db/client';
import { JobRepository } from '../../src/db/job-repo';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { CampaignRepository } from '../../src/db/repo/campaign-repo';
import { DiscoveryRepository } from '../../src/db/repo/discovery-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { QuotaRepository } from '../../src/db/repo/quota-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { GlobalRateGovernor } from '../../src/worker/governor';
import { executeDiscoveryJob } from '../../src/worker/jobs/discovery-job';
import { qualifyPendingCampaignBusinesses } from '../../src/worker/jobs/discovery-qualifier';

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

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-recov-test-'));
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

describe('Discovery crash recovery, pause/resume, and idempotency', () => {
  it('recovers from mid-run failure/restart and resumes without duplicating businesses', async () => {
    const dbPath = createTempDbPath();
    const nominatimFixtures = JSON.parse(
      fs.readFileSync(path.join(FIXTURES_DIR, 'nominatim-tiruppur.json'), 'utf8'),
    ) as { single: unknown };
    const overpassFixture = JSON.parse(
      fs.readFileSync(path.join(FIXTURES_DIR, 'overpass-tiruppur.json'), 'utf8'),
    ) as unknown;

    let campaignId = '';
    let runId = '';

    // Session 1: Nominatim succeeds, first Overpass fails with 500
    const db1 = openDatabase({ dbPath });
    try {
      runMigrations(db1);
      const serviceRepo = new ServiceRepository(db1);
      const playbookRepo = new PlaybookRepository(db1);
      const campaignRepo = new CampaignRepository(db1);
      const discoveryRepo = new DiscoveryRepository(db1);
      const jobRepo = new JobRepository(db1);
      const quotaRepo = new QuotaRepository(db1);

      quotaRepo.updateGovernorSettings({ nominatimContactEmail: 'ops@example.com' });

      const svc = serviceRepo.create({
        code: 'web_setup',
        name: 'Website Setup',
        description: 'Clinic & workshop website.',
        portfolioUrls: [],
        active: true,
      });

      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
      const bundle = loadAllPlaybooks(readWorkspacePlaybooks(), CATEGORIES_JSON, [svc]);
      playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));
      const playbooks = playbookRepo.list(categories, [svc]);

      const campaign = campaignRepo.create(
        {
          name: 'Tiruppur Recovery Test',
          config: {
            locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Tiruppur' }],
            categoryCodes: ['dental', 'auto-workshop'],
            serviceCodes: ['web_setup'],
            targetCount: 50,
            websiteFilter: 'all',
            minScore: 40,
            contactRequirement: 'any',
          },
        },
        categories,
        playbooks,
        [svc],
      );
      campaignId = campaign.id;

      const run = discoveryRepo.createRun(campaignId, null);
      runId = run.id;
      const job = jobRepo.enqueueJob('campaign_discovery', { campaignId, runId });
      discoveryRepo.updateRun(runId, { jobId: job.id });

      const fetchSession1 = vi
        .fn()
        // Nominatim succeeds
        .mockResolvedValueOnce(new Response(JSON.stringify(nominatimFixtures.single), { status: 200 }))
        // Overpass fails all retries -> simulates mid-run network failure
        .mockResolvedValue(new Response('overpass outage', { status: 503 }));

      const governor1 = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: fetchSession1 as unknown as typeof fetch,
        sleepMs: async () => undefined,
      });

      const failedRun = await executeDiscoveryJob(
        {
          db: db1,
          governor: governor1,
          categories,
          denylistDomains: DENYLIST,
        },
        { campaignId, runId },
        new AbortController().signal,
      );

      expect(failedRun.state).toBe('failed');
      expect(failedRun.lastError).toMatch(/503/);
      expect(failedRun.counters.failedRequests).toBe(1);
    } finally {
      db1.close();
    }

    // Session 2: Simulated app restart -> resume run from cached area & checkpoint
    const db2 = openDatabase({ dbPath });
    try {
      runMigrations(db2);
      const quotaRepo = new QuotaRepository(db2);
      const discoveryRepo = new DiscoveryRepository(db2);
      const businessRepo = new BusinessRepository(db2);
      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;

      const fetchSession2 = vi.fn(async (url: string | URL | Request) => {
        const urlStr = String(url);
        if (urlStr.includes('nominatim')) {
          throw new Error('Nominatim should have hit area_cache after restart!');
        }
        return new Response(JSON.stringify(overpassFixture), { status: 200 });
      });

      const governor2 = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: fetchSession2 as unknown as typeof fetch,
        sleepMs: async () => undefined,
      });

      discoveryRepo.updateRun(runId, { state: 'queued', lastError: null });
      const resumed = await executeDiscoveryJob(
        {
          db: db2,
          governor: governor2,
          categories,
          denylistDomains: DENYLIST,
        },
        { campaignId, runId },
        new AbortController().signal,
      );

      expect(resumed.state).toBe('completed');
      const businessesAfterFirst = businessRepo.listBusinesses({ campaignId });
      expect(businessesAfterFirst.length).toBeGreaterThan(0);

      // Run a second discovery pass against the exact same source data -> 0 new duplicate businesses
      const run2 = discoveryRepo.createRun(campaignId, null);
      const secondRun = await executeDiscoveryJob(
        {
          db: db2,
          governor: governor2,
          categories,
          denylistDomains: DENYLIST,
        },
        { campaignId, runId: run2.id },
        new AbortController().signal,
      );
      expect(secondRun.state).toBe('completed');
      const businessesAfterSecond = businessRepo.listBusinesses({ campaignId });
      expect(businessesAfterSecond).toHaveLength(businessesAfterFirst.length);
    } finally {
      db2.close();
    }
  });

  it('continues to Wikidata and completes when Overpass fails', async () => {
    const dbPath = createTempDbPath();
    const nominatimFixtures = JSON.parse(
      fs.readFileSync(path.join(FIXTURES_DIR, 'nominatim-tiruppur.json'), 'utf8'),
    ) as { single: unknown };

    const db = openDatabase({ dbPath });
    try {
      runMigrations(db);
      const serviceRepo = new ServiceRepository(db);
      const playbookRepo = new PlaybookRepository(db);
      const campaignRepo = new CampaignRepository(db);
      const discoveryRepo = new DiscoveryRepository(db);
      const quotaRepo = new QuotaRepository(db);

      quotaRepo.updateGovernorSettings({ nominatimContactEmail: 'ops@example.com' });

      const svc = serviceRepo.create({
        code: 'web_setup',
        name: 'Website Setup',
        description: 'Clinic & workshop website.',
        portfolioUrls: [],
        active: true,
      });

      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
      const bundle = loadAllPlaybooks(readWorkspacePlaybooks(), CATEGORIES_JSON, [svc]);
      playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));
      const playbooks = playbookRepo.list(categories, [svc]);

      const campaign = campaignRepo.create(
        {
          name: 'Overpass Fallback Test',
          pipelineMode: 'full_pipeline',
          goalQualifiedCount: 5,
          config: {
            locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Tiruppur' }],
            categoryCodes: ['dental'],
            serviceCodes: ['web_setup'],
            targetCount: 5,
            websiteFilter: 'all',
            minScore: 0,
            contactRequirement: 'any',
          },
        },
        categories,
        playbooks,
        [svc],
      );

      const run = discoveryRepo.createRun(campaign.id, null);

      const wikidataResponse = {
        results: {
          bindings: [
            {
              item: { value: 'http://www.wikidata.org/entity/Q999001' },
              itemLabel: { value: 'Fallback Dental Clinic' },
              coord: { value: 'Point(77.3411 11.1085)' },
            },
          ],
        },
      };

      const fetchImpl = vi.fn(async (url: string | URL | Request) => {
        const urlStr = String(url);
        if (urlStr.includes('nominatim')) {
          return new Response(JSON.stringify(nominatimFixtures.single), { status: 200 });
        }
        if (urlStr.includes('overpass')) {
          return new Response('overpass outage', { status: 503 });
        }
        if (urlStr.includes('wikidata.org')) {
          return new Response(JSON.stringify(wikidataResponse), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      });

      const governor = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleepMs: async () => undefined,
      });

      const result = await executeDiscoveryJob(
        {
          db,
          governor,
          categories,
          denylistDomains: DENYLIST,
        },
        { campaignId: campaign.id, runId: run.id },
        new AbortController().signal,
      );

      expect(result.state).toBe('completed');
      expect(result.checkpoint.osmStatus).toBe('failed');
      expect(result.sourceCoverage.osm_overpass?.status).toBe('error');
      expect(result.sourceCoverage.wikidata?.retrieved).toBe(1);
      expect(result.qualifiedMatchedCount).toBe(1);
    } finally {
      db.close();
    }
  });

  it('qualifies more than 30 pending discovered businesses without truncating', async () => {
    const dbPath = createTempDbPath();
    const db = openDatabase({ dbPath });
    try {
      runMigrations(db);
      const serviceRepo = new ServiceRepository(db);
      const playbookRepo = new PlaybookRepository(db);
      const campaignRepo = new CampaignRepository(db);
      const businessRepo = new BusinessRepository(db);
      const quotaRepo = new QuotaRepository(db);

      const svc = serviceRepo.create({
        code: 'web_setup',
        name: 'Website Setup',
        description: 'Clinic & workshop website.',
        portfolioUrls: [],
        active: true,
      });

      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
      const bundle = loadAllPlaybooks(readWorkspacePlaybooks(), CATEGORIES_JSON, [svc]);
      playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));
      const playbooks = playbookRepo.list(categories, [svc]);

      const campaign = campaignRepo.create(
        {
          name: 'Large Batch Qualification Test',
          pipelineMode: 'full_pipeline',
          goalQualifiedCount: 50,
          config: {
            locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Tiruppur' }],
            categoryCodes: ['dental'],
            serviceCodes: ['web_setup'],
            targetCount: 50,
            websiteFilter: 'all',
            minScore: 0,
            contactRequirement: 'any',
          },
        },
        categories,
        playbooks,
        [svc],
      );

      const candidates = Array.from({ length: 35 }, (_, idx) => ({
        sourceCode: 'osm_overpass' as const,
        sourceRef: `node/batch-${idx + 1}`,
        recordLicence: 'ODbL',
        displayName: `Smile Care Center Alpha-${String.fromCharCode(65 + (idx % 26))}-${idx + 100}`,
        categoryCode: 'dental',
        lat: 11.1 + idx * 0.01,
        lon: 77.34 + idx * 0.01,
        address: { street: `${idx + 100} Distinct Ave`, city: 'Tiruppur', state: 'Tamil Nadu', countryCode: 'IN' },
        city: 'Tiruppur',
        state: 'Tamil Nadu',
        countryCode: 'IN',
        phoneRaw: null,
        websiteRaw: null,
        emailRaw: null,
        notes: null,
        rawPayload: { idx },
      }));

      businessRepo.ingestCandidatesBatch(candidates, {
        campaignId: campaign.id,
        denylistDomains: DENYLIST,
        fallbackCountryCode: 'IN',
      });

      const governor = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: (async () => new Response('', { status: 404 })) as unknown as typeof fetch,
        sleepMs: async () => undefined,
      });

      const summary = await qualifyPendingCampaignBusinesses(
        db,
        {
          campaign,
          categories,
          denylistDomains: DENYLIST,
          governor,
        },
        {
          qualifiedGoal: 50,
          existingCoverage: {
            // Simulate stale raw count larger than deduplicated count
            osm_overpass: { retrieved: 99, qualified: 0, status: 'ready' },
          },
        },
        new AbortController().signal,
      );

      expect(summary.rawCheckedCount).toBe(35);
      expect(summary.qualifiedMatchedCount).toBe(35);
      expect(summary.sourceCoverage.osm_overpass?.retrieved).toBe(35);
      expect(summary.sourceCoverage.osm_overpass?.qualified).toBe(35);
    } finally {
      db.close();
    }
  });

  it('allows businessName-only bounds, filters Overture/FSQ SQL by businessName, and falls back to a synthetic manual_search candidate when sources return 0', async () => {
    expect(
      validateCampaignMvpBounds('Name-only Search', {
        locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Tiruppur' }],
        categoryCodes: [],
        targetCount: 10,
        businessName: 'Sri Lakshmi Textiles',
      }),
    ).toEqual([]);

    expect(
      validateCampaignMvpBounds('Empty Name & Categories', {
        locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Tiruppur' }],
        categoryCodes: [],
        targetCount: 10,
        businessName: '   ',
      }),
    ).toHaveLength(1);

    const ovtQuery = buildOvertureParquetSql(
      'overture.parquet',
      {
        hasTaxonomy: true,
        hasBasicCategory: true,
        hasLegacyCategories: false,
        hasEmails: true,
        hasSocials: true,
        hasOperatingStatus: true,
        hasSources: true,
        hasBbox: true,
      },
      { businessName: 'Sri Lakshmi' },
    );
    expect(ovtQuery.sql).toContain("LOWER(COALESCE(names.primary, '')) LIKE $2");
    expect(ovtQuery.params).toContain('%sri lakshmi%');

    const fsqQuery = buildFoursquareParquetSql('fsq.parquet', {
      businessName: 'Sri Lakshmi',
    });
    expect(fsqQuery.sql).toContain("LOWER(COALESCE(name, '')) LIKE $2");
    expect(fsqQuery.params).toContain('%sri lakshmi%');

    const dbPath = createTempDbPath();
    const nominatimFixtures = JSON.parse(
      fs.readFileSync(path.join(FIXTURES_DIR, 'nominatim-tiruppur.json'), 'utf8'),
    ) as { single: unknown };

    const db = openDatabase({ dbPath });
    try {
      runMigrations(db);
      const serviceRepo = new ServiceRepository(db);
      const playbookRepo = new PlaybookRepository(db);
      const campaignRepo = new CampaignRepository(db);
      const discoveryRepo = new DiscoveryRepository(db);
      const jobRepo = new JobRepository(db);
      const quotaRepo = new QuotaRepository(db);
      const businessRepo = new BusinessRepository(db);

      quotaRepo.updateGovernorSettings({ nominatimContactEmail: 'ops@example.com' });

      const svc = serviceRepo.create({
        code: 'web_setup',
        name: 'Website Setup',
        description: 'Business website setup.',
        portfolioUrls: [],
        active: true,
      });

      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
      const bundle = loadAllPlaybooks(readWorkspacePlaybooks(), CATEGORIES_JSON, [svc]);
      playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));
      const playbooks = playbookRepo.list(categories, [svc]);

      const campaign = campaignRepo.create(
        {
          name: 'Name Only Fallback Test',
          config: {
            locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Tiruppur' }],
            categoryCodes: [],
            businessName: 'Unlisted Boutique Mill',
            serviceCodes: ['web_setup'],
            targetCount: 10,
            websiteFilter: 'all',
            minScore: 0,
            contactRequirement: 'any',
          },
        },
        categories,
        playbooks,
        [svc],
      );

      const run = discoveryRepo.createRun(campaign.id, null);
      const job = jobRepo.enqueueJob('campaign_discovery', { campaignId: campaign.id, runId: run.id });
      discoveryRepo.updateRun(run.id, { jobId: job.id });

      const fetchEmptySources = vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('nominatim')) {
          return new Response(JSON.stringify(nominatimFixtures.single), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('overpass')) {
          return new Response(JSON.stringify({ elements: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ results: { bindings: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

      const governor = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: fetchEmptySources as unknown as typeof fetch,
        sleepMs: async () => undefined,
      });

      const completed = await executeDiscoveryJob(
        { db, governor, categories, denylistDomains: DENYLIST },
        { campaignId: campaign.id, runId: run.id },
        new AbortController().signal,
      );

      expect(completed.state).toBe('completed');
      expect(completed.counters.created).toBe(1);
      const businesses = businessRepo.listBusinesses({ campaignId: campaign.id, limit: 10 });
      expect(businesses).toHaveLength(1);
      expect(businesses[0]?.displayName).toBe('Unlisted Boutique Mill');
      expect(businesses[0]?.notes).toBe('manual_search');
    } finally {
      db.close();
    }
  });
});
