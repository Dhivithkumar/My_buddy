import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseAndValidateCategories,
  parseDenylistDomains,
  loadAllPlaybooks,
} from '../../src/core';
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
});
