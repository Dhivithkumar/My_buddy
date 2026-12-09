import { describe, expect, it, vi } from 'vitest';
import { MockAgent } from 'undici';
import { parseDenylistDomains } from '../../src/core/normalize/domain';
import { openDatabase } from '../../src/db/client';
import { JobRepository } from '../../src/db/job-repo';
import { runMigrations } from '../../src/db/migrate';
import { AreaCacheRepository } from '../../src/db/repo/area-cache-repo';
import { DailyRunRepository } from '../../src/db/repo/daily-run-repo';
import { MarketRepository } from '../../src/db/repo/market-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { QuotaRepository } from '../../src/db/repo/quota-repo';
import { SecretRepository } from '../../src/db/repo/secret-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { SettingRepository } from '../../src/db/repo/setting-repo';
import { MainDraftRunner } from '../../src/main/ai/draft-runner';
import { CatalogDataLoader } from '../../src/main/data-loader';
import { MainSecretVault } from '../../src/main/gmail/token-store';
import { DailyLeadDropCoordinator } from '../../src/main/scheduler/daily-coordinator';
import { WindowsTaskScheduler } from '../../src/main/scheduler/task-scheduler';
import { createLogger } from '../../src/main/logger';
import type { WorkerHost } from '../../src/main/worker-host';
import { executeDailyLeadDropCycle } from '../../src/worker/daily';
import { GlobalRateGovernor } from '../../src/worker/governor';
import { MemoryGuard } from '../../src/worker/memory-guard';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
  },
}));

vi.mock('../../src/main/secrets', () => ({
  isSecretStorageAvailable: () => true,
  encryptSecret: (plaintext: string) => Buffer.from(`MOCK_ENC:${plaintext}`, 'utf8'),
  decryptSecret: (blob: Buffer) => {
    const raw = blob.toString('utf8');
    return raw.startsWith('MOCK_ENC:') ? raw.slice('MOCK_ENC:'.length) : raw;
  },
}));

const DENYLIST = parseDenylistDomains('facebook.com\njustdial.com');

function makeStubDns(): DnsAndTlsAdapter {
  return {
    async resolvePublicIps() {
      return { ok: true, addresses: [{ address: '93.184.216.34', family: 4 }] };
    },
    async inspectDomainDns() {
      return {
        checked: true,
        hasAddressRecords: true,
        aRecords: ['93.184.216.34'],
        aaaaRecords: [],
        mxHosts: ['mail.freshsmile.in'],
        hasValidMx: true,
        hasNullMx: false,
      };
    },
    async inspectTls(hostname) {
      return {
        checked: true,
        valid: true,
        subjectCn: hostname,
        subjectAltNames: [hostname],
      };
    },
  };
}

describe('Phase 6b Daily Lead Drop End-to-End Pipeline', () => {
  it('runs lightweight Overpass on battery, skips pre-existing businesses strictly, drafts eligible leads, and stops duplicate cycles', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();

    try {
      const settingRepo = new SettingRepository(db);
      settingRepo.updateProfile({
        yourName: 'Dhivith Kumar',
        businessName: 'Bright Local Studio',
        physicalAddress: '42 MG Road, Bengaluru 560001',
        phone: '+91 80 4111 2222',
        email: 'hello@brightlocal.in',
        emailSignature: 'Bright Local Studio',
        writingTone: 'consultative',
        defaultLanguage: 'en',
        writingStyleSamples: ['Quick note on your clinic website.'],
      });
      settingRepo.updateDailyLeadDropConfig({ enabled: true });

      const quotaRepo = new QuotaRepository(db);
      quotaRepo.updateGovernorSettings({
        nominatimContactEmail: 'ops@brightlocal.in',
      });

      const logger = createLogger({ name: 'test-daily' });
      const dataLoader = new CatalogDataLoader(logger);
      const categories = dataLoader.loadCategories().categories;
      const serviceRepo = new ServiceRepository(db);
      const service = serviceRepo.create({
        code: 'clinic_website_rebuild',
        name: 'Clinic Website Rebuild',
        description: 'Fast accessible clinic site with clear booking',
        priceFrom: 15000,
        portfolioUrls: ['https://brightlocal.in/work/dental'],
        active: true,
      });
      const playbookRepo = new PlaybookRepository(db);
      const seedPlaybooks = dataLoader.loadSeedPlaybooks([service]);
      playbookRepo.seedDefaultsIfMissing(seedPlaybooks.defaults);

      // Configure 2 market cells: enabled IN dental, disabled IN salon
      const secondCategoryCode = categories.find((c) => c.active && c.code !== 'dental')!.code;
      const marketRepo = new MarketRepository(db);
      const activeCell = marketRepo.createCell(
        { countryCode: 'IN', city: 'Bengaluru', state: 'Karnataka', categoryCode: 'dental' },
        categories,
      );
      const disabledCell = marketRepo.createCell(
        {
          countryCode: 'IN',
          city: 'Mysuru',
          state: 'Karnataka',
          categoryCode: secondCategoryCode,
          enabled: false,
        },
        categories,
      );

      // Seed cached area matching normalizeAreaQueryKey({ city, state, country }) -> "bengaluru|karnataka|in"
      new AreaCacheRepository(db).saveArea({
        queryKey: 'bengaluru|karnataka|in',
        displayName: 'Bengaluru, Karnataka, India',
        countryCode: 'IN',
        osmRelationId: 7902476,
        bbox: { minLon: 77.45, minLat: 12.85, maxLon: 77.75, maxLat: 13.1 },
      });

      // Seed a pre-existing UNQUALIFIED business predating today's run -> MUST be duplicate_skipped
      db.prepare(
        `INSERT INTO business (
          id, display_name, name_norm, category_code, lat, lon, geohash7, city, state, country_code,
          registrable_domain, status, do_not_contact, created_at, updated_at
        ) VALUES ('biz_existing_old', 'Existing Smile', 'existing smile', 'dental',
                  12.9716, 77.5946, 'tdr1y1h', 'Bengaluru', 'Karnataka', 'IN',
                  'existingsmile.in', 'Discovered', 0, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z')`,
      ).run();

      // Mock Overpass response containing Existing Smile (duplicate) + Fresh Smile (official site) + No-Email Clinic
      const overpassFetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            elements: [
              {
                type: 'node',
                id: 1001,
                lat: 12.9716,
                lon: 77.5946,
                tags: {
                  name: 'Existing Smile',
                  amenity: 'dentist',
                  website: 'https://existingsmile.in',
                },
              },
              {
                type: 'node',
                id: 1002,
                lat: 12.9725,
                lon: 77.5955,
                tags: {
                  name: 'Fresh Smile Dental',
                  amenity: 'dentist',
                  website: 'https://freshsmile.in',
                  phone: '+91 80 4123 9999',
                  'addr:city': 'Bengaluru',
                },
              },
              {
                type: 'node',
                id: 1003,
                lat: 12.9735,
                lon: 77.5965,
                tags: {
                  name: 'Walkin Only Dental',
                  amenity: 'dentist',
                  'addr:city': 'Bengaluru',
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ) as unknown as typeof fetch;

      const freshPool = mockAgent.get('https://freshsmile.in');
      freshPool.intercept({ path: '/robots.txt', method: 'GET' }).reply(200, 'User-agent: *\nAllow: /').persist();
      freshPool.intercept({ path: '/', method: 'HEAD' }).reply(200, '').persist();
      freshPool.intercept({ path: '/', method: 'GET' }).reply(
        200,
        '<html><head><title>Fresh Smile Dental — Bengaluru</title></head><body><h1>Fresh Smile Dental</h1><p>Bengaluru, Karnataka</p><a href="tel:+918041239999">Call</a><a href="mailto:care@freshsmile.in">Email Clinic</a></body></html>',
        { headers: { 'content-type': 'text/html' } },
      ).persist();

      const oldPool = mockAgent.get('https://existingsmile.in');
      oldPool.intercept({ path: '/robots.txt', method: 'GET' }).reply(200, 'User-agent: *\nAllow: /').persist();
      oldPool.intercept({ path: '/', method: 'HEAD' }).reply(404, '').persist();
      oldPool.intercept({ path: '/', method: 'GET' }).reply(404, 'Not found').persist();

      const governor = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: overpassFetch,
        sleepMs: async () => {},
      });

      const jobRepo = new JobRepository(db);
      const vault = new MainSecretVault(new SecretRepository(db));
      const draftRunner = new MainDraftRunner(db, vault, governor);
      const workerHostMock = { wake: vi.fn() } as unknown as WorkerHost;
      const scheduler = new WindowsTaskScheduler({
        currentExePath: 'C:\\MyBuddyAI.exe',
        isPackaged: false,
      });

      const coordinator = new DailyLeadDropCoordinator(
        db,
        jobRepo,
        workerHostMock,
        draftRunner,
        scheduler,
        logger,
        () => true, // Simulate ON BATTERY
      );

      // Disabled -> task_scheduler trigger refused
      settingRepo.updateDailyLeadDropConfig({ enabled: false });
      const blockedStartup = await coordinator.triggerCycle({ triggerSource: 'task_scheduler' });
      expect(blockedStartup.started).toBe(false);

      // Enabled -> starts daily cycle and enqueues single active deduped job
      settingRepo.updateDailyLeadDropConfig({ enabled: true });
      const started = await coordinator.triggerCycle({ triggerSource: 'task_scheduler' });
      expect(started.started).toBe(true);
      expect(started.run).not.toBeNull();

      // Second trigger while running/queued MUST NOT create a duplicate daily job
      const dupTrigger = await coordinator.triggerCycle({ triggerSource: 'task_scheduler' });
      expect(dupTrigger.started).toBe(false);

      const memoryGuard = new MemoryGuard();
      const workerOutcome = await executeDailyLeadDropCycle(
        {
          db,
          governor,
          memoryGuard,
          categories,
          denylistDomains: DENYLIST,
          dnsTlsAdapter: makeStubDns(),
          sharedDispatcher: mockAgent,
        },
        {
          dailyRunId: started.run!.id,
          onBatteryPower: true,
        },
        new AbortController().signal,
      );

      expect(workerOutcome.readyForDrafting).toBe(true);
      expect(workerOutcome.eligibleBusinessIds.length).toBe(1);

      await coordinator.handleReadyForDrafting({
        dailyRunId: workerOutcome.dailyRunId,
        eligibleBusinessIds: workerOutcome.eligibleBusinessIds,
      });

      const dailyRepo = new DailyRunRepository(db);
      const finalRun = dailyRepo.getRunById(started.run!.id)!;
      // Strict freshness: Existing Smile counted in duplicatesSkippedCount; Fresh Smile + Walkin Only in freshDiscoveredCount
      expect(finalRun.duplicatesSkippedCount).toBe(1);
      expect(finalRun.freshDiscoveredCount).toBe(2);
      expect(finalRun.freshQualifiedCount).toBe(1);
      expect(finalRun.rejectedCount).toBe(1);
      expect(finalRun.draftsPreparedCount).toBe(1);
      expect(finalRun.marketsSkippedCount).toBe(1);
      expect(finalRun.marketsProcessedCount).toBe(1);
      // Only 1 qualified lead -> honest 'partial' (never fabricated to reach 20!)
      expect(finalRun.status).toBe('partial');
      expect(finalRun.quotaOrPowerNotice).toContain('battery');

      const logs = dailyRepo.listMarketLogsForRun(finalRun.id);
      const disabledLog = logs.find((l) => l.marketCellId === disabledCell.id);
      expect(disabledLog?.outcome).toBe('skipped');
      expect(disabledLog?.skipOrErrorReason).toBe('disabled');
      const activeLog = logs.find((l) => l.marketCellId === activeCell.id);
      expect(activeLog?.outcome).toBe('processed');

      // Resumption after MemoryGuard pause (< 2 GB) resumes cleanly without duplicate leads
      const { run: pauseRun } = dailyRepo.createOrResumeRun({
        runDateLocal: '2026-11-28',
        triggerSource: 'manual',
      });
      const lowMemGuard = new MemoryGuard({ pauseBelowMB: 999_999, resumeAboveMB: 999_999 });
      const pausedOutcome = await executeDailyLeadDropCycle(
        {
          db,
          governor,
          memoryGuard: lowMemGuard,
          categories,
          denylistDomains: DENYLIST,
        },
        { dailyRunId: pauseRun.id, onBatteryPower: false },
        new AbortController().signal,
      );
      expect(pausedOutcome.pausedForMemory).toBe(true);
      expect(pausedOutcome.status).toBe('paused_resource');
    } finally {
      await mockAgent.close();
      db.close();
    }
  });
});
