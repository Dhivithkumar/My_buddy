import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDefaultPlaybookForCustomCategory,
  evaluateMemoryGuard,
  parseDenylistDomains,
  resolveHardwareThrottleProfile,
} from '../../src/core';
import { openDatabase, type SqliteDatabase } from '../../src/db/client';
import { JobRepository } from '../../src/db/job-repo';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { CampaignRepository } from '../../src/db/repo/campaign-repo';
import { CategoryRepository } from '../../src/db/repo/category-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { DailyRunRepository } from '../../src/db/repo/daily-run-repo';
import { DiscoveryRepository } from '../../src/db/repo/discovery-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { HomeRepository } from '../../src/db/repo/home-repo';
import { OpportunityRepository } from '../../src/db/repo/opportunity-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { SettingRepository } from '../../src/db/repo/setting-repo';
import { showDesktopNotification } from '../../src/main/notifications';
import { DailyLeadDropCoordinator } from '../../src/main/scheduler/daily-coordinator';
import { recoverInterruptedStartupState } from '../../src/main/startup-recovery';
import { executeScoringRunJob } from '../../src/worker/jobs/opportunity-scoring-job';
import { MemoryGuard } from '../../src/worker/memory-guard';

const DENYLIST = parseDenylistDomains('facebook.com\n');

describe('Milestone 5: Daily routine notifications, crash recovery, and Ryzen 5500U throttling', () => {
  const dbs: SqliteDatabase[] = [];

  afterEach(() => {
    for (const db of dbs.splice(0)) {
      db.close();
    }
  });

  function setupDb(): SqliteDatabase {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);
    dbs.push(db);
    return db;
  }

  it('recovers interrupted discovery, research, and daily jobs cleanly on startup', () => {
    const db = setupDb();
    const jobRepo = new JobRepository(db);
    const campaignRepo = new CampaignRepository(db);
    const discoveryRepo = new DiscoveryRepository(db);
    const dailyRepo = new DailyRunRepository(db);
    const homeRepo = new HomeRepository(db);
    const categoryRepo = new CategoryRepository(db);
    const serviceRepo = new ServiceRepository(db);
    const playbookRepo = new PlaybookRepository(db);

    const cat = categoryRepo.createCustomCategory({
      name: 'Furniture Stores',
      overtureTerms: ['furniture'],
      fsqTerms: ['furniture'],
    });
    const [svc] = serviceRepo.quickAddPresets(['business_website']);
    playbookRepo.seedDefaultsIfMissing([
      buildDefaultPlaybookForCustomCategory({
        categoryCode: cat.code,
        categoryName: cat.name,
      }),
    ]);
    const categories = categoryRepo.listAll();
    const playbooks = playbookRepo.list(categories, serviceRepo.list());

    const campaign = campaignRepo.create(
      {
        name: 'Tiruppur Furniture Crash Recovery',
        config: {
          locations: [{ country: 'IN', state: 'TN', city: 'Tiruppur' }],
          categoryCodes: [cat.code],
          serviceCodes: [svc!.code],
          targetCount: 50,
          websiteFilter: 'all',
          minScore: 0,
          contactRequirement: 'any',
        },
      },
      categories,
      playbooks,
      serviceRepo.list(),
    );

    const run = discoveryRepo.createRun(campaign.id, null);
    const discoveryJob = jobRepo.enqueueJob('campaign_discovery', {
      campaignId: campaign.id,
      runId: run.id,
    });
    discoveryRepo.updateRun(run.id, {
      jobId: discoveryJob.id,
      state: 'running',
      currentStage: 'overture_query',
      checkpoint: {
        stage: 'overture_query',
        categoryIndex: 0,
        overtureOffset: 50,
        fsqOffset: 0,
        osmDoneCategories: [],
        wikidataDoneCategories: [],
        overtureStatus: 'ready',
        fsqStatus: 'pending',
        osmStatus: 'pending',
        wikidataStatus: 'pending',
      },
    });
    // Simulate worker holding an unexpired lease when power went out
    jobRepo.claimNextJob('dead-worker-pid-123', 60_000, Date.now());

    // Also enqueue and simulate running research job + running daily_run
    jobRepo.enqueueJob('campaign_website_research', {
      campaignId: campaign.id,
      recheckStaleOnly: false,
      enableCandidateProbe: false,
      enableCtLookup: false,
      limit: 25,
    });
    jobRepo.claimNextJob('dead-worker-pid-123', 60_000, Date.now());

    const dailyCreated = dailyRepo.createOrResumeRun({
      runDateLocal: '2026-12-01',
      triggerSource: 'manual',
    });
    dailyRepo.updateRunPatch(dailyCreated.run.id, { status: 'running' });

    const summary = recoverInterruptedStartupState(db, Date.now());

    expect(summary.pausedDiscoveryCampaignIds).toEqual([campaign.id]);
    expect(summary.requeuedJobsCount).toBe(1);
    expect(summary.pausedDailyRunsCount).toBe(1);

    const recoveredRun = discoveryRepo.getLatestRunForCampaign(campaign.id);
    expect(recoveredRun?.state).toBe('paused');
    expect(recoveredRun?.checkpoint.overtureOffset).toBe(50);

    const recoveredDaily = dailyRepo.getRunById(dailyCreated.run.id);
    expect(recoveredDaily?.status).toBe('paused_resource');

    const home = homeRepo.getSummary();
    expect(home.latestSearch?.campaignId).toBe(campaign.id);
    expect(home.latestSearch?.runState).toBe('paused');
  });

  it('computes Ryzen 5 5500U / 16 GB throttling profiles and MemoryGuard hysteresis safely', () => {
    const low = resolveHardwareThrottleProfile({ freeSystemMB: 1800, onBatteryPower: false });
    expect(low.allowHeavyParquet).toBe(false);
    expect(low.duckdbMemoryLimit).toBe('512MB');
    expect(low.duckdbThreads).toBe(1);
    expect(low.renderWindowAllowed).toBe(false);

    const battery = resolveHardwareThrottleProfile({ freeSystemMB: 6500, onBatteryPower: true });
    expect(battery.allowHeavyParquet).toBe(false);
    expect(battery.duckdbThreads).toBe(2);
    expect(battery.httpConcurrency).toBe(2);

    const balanced = resolveHardwareThrottleProfile({ freeSystemMB: 4200, onBatteryPower: false });
    expect(balanced.allowHeavyParquet).toBe(true);
    expect(balanced.duckdbMemoryLimit).toBe('768MB');
    expect(balanced.duckdbThreads).toBe(2);
    expect(balanced.renderWindowAllowed).toBe(true);

    const high = resolveHardwareThrottleProfile({ freeSystemMB: 9000, onBatteryPower: false });
    expect(high.allowHeavyParquet).toBe(true);
    expect(high.duckdbMemoryLimit).toBe('1GB');
    expect(high.duckdbThreads).toBe(4);

    // Hysteresis prevents rapid oscillation between 2048 MB and 2560 MB
    const guard = new MemoryGuard();
    expect(evaluateMemoryGuard(1900, false).paused).toBe(true);
    expect(evaluateMemoryGuard(2300, true).paused).toBe(true);
    expect(evaluateMemoryGuard(2700, true).paused).toBe(false);
    expect(typeof guard.sample().freeSystemMB).toBe('number');
  });

  it('persists milestone 5 daily metrics and fires safe desktop notifications without auto-sending', async () => {
    const db = setupDb();
    const dailyRepo = new DailyRunRepository(db);
    const jobRepo = new JobRepository(db);
    const businessRepo = new BusinessRepository(db);
    const contactRepo = new ContactPointRepository(db);
    const evRepo = new EvidenceRepository(db);
    const factRepo = new FactRepository(db);
    const categoryRepo = new CategoryRepository(db);
    const serviceRepo = new ServiceRepository(db);
    const oppRepo = new OpportunityRepository(db);
    const settingRepo = new SettingRepository(db);

    settingRepo.updateDailyLeadDropConfig({ dailyQualifiedTarget: 1, dailyDraftTarget: 1 });
    const [svc] = serviceRepo.quickAddPresets(['website_redesign']);

    businessRepo.ingestCandidatesBatch(
      [
        {
          sourceCode: 'osm_overpass',
          sourceRef: 'osm:node:99001',
          recordLicence: 'ODbL-1.0',
          displayName: 'Coimbatore Craft Studio',
          categoryCode: 'textile-manufacturing',
          lat: 11.0168,
          lon: 76.9558,
          address: { locality: 'Coimbatore', countryCode: 'IN' },
          city: 'Coimbatore',
          state: 'TN',
          countryCode: 'IN',
          phoneRaw: '+91 422 2200100',
          websiteRaw: 'https://craftstudio.example.com',
          emailRaw: 'owner@craftstudio.example.com',
          notes: null,
          rawPayload: { name: 'Coimbatore Craft Studio' },
        },
      ],
      { campaignId: null, denylistDomains: DENYLIST, fallbackCountryCode: 'IN' },
    );

    const biz = businessRepo.listBusinesses({})[0]!;
    const ev = evRepo.append({
      businessId: biz.id,
      kind: 'html_signal',
      url: 'https://craftstudio.example.com/contact',
      observedAt: '2026-12-01T08:00:00.000Z',
      value: { email: 'owner@craftstudio.example.com' },
      collectorVersion: '1.0.0',
    });
    contactRepo.upsertContact({
      businessId: biz.id,
      type: 'email',
      value: 'owner@craftstudio.example.com',
      valueNorm: 'owner@craftstudio.example.com',
      verificationLevel: 'published_on_official_site',
      sourceEvidenceId: ev.id,
      personName: 'Kavitha Nair',
      roleDesignation: 'Founder',
    });
    const fact = factRepo.recordFact({
      businessId: biz.id,
      key: 'official_website_url',
      value: 'https://craftstudio.example.com',
      evidenceIds: [ev.id],
      confirmedBy: 'human',
      sourceRank: 1,
    });
    oppRepo.syncBusinessOpportunities(biz.id, [
      {
        code: 'svc_website_redesign_outdated',
        title: 'Refresh desktop website',
        problemText: 'No responsive mobile viewport found.',
        serviceId: svc!.id,
        serviceCode: svc!.code,
        evidenceFactIds: [fact!.id],
        evidenceIds: [ev.id],
        inferred: false,
        confidence: 'high',
        confidenceReason: 'Observed website signals',
        missingInfo: [],
        angle: 'modern_responsive_redesign',
        playbookCategory: 'textile-manufacturing',
        playbookVersion: 1,
        inputFingerprint: 'fp_m5_1',
      },
    ]);

    await executeScoringRunJob(
      db,
      { categories: categoryRepo.listAll(), memoryGuard: new MemoryGuard() },
      { businessId: biz.id },
      new AbortController().signal,
    );

    const daily = dailyRepo.createOrResumeRun({
      runDateLocal: '2026-12-01',
      triggerSource: 'manual',
    });
    dailyRepo.updateRunPatch(daily.run.id, {
      websiteResearchedCount: 4,
      contactsVerifiedCount: 2,
      presetId: 'website_redesign',
    });

    const marketCellRow = db
      .prepare<[], { id: string }>('SELECT id FROM market_cell LIMIT 1')
      .get();
    const cellId = marketCellRow?.id ?? 'mc-1';
    if (!marketCellRow) {
      db.prepare(
        `INSERT INTO market_cell (id, country_code, city, state, category_code, enabled, sort_order, created_at, updated_at)
         VALUES ('mc-1', 'IN', 'Coimbatore', 'TN', 'textile-manufacturing', 1, 1, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
      ).run();
    }

    dailyRepo.recordLeadOutcome({
      dailyRunId: daily.run.id,
      businessId: biz.id,
      marketCellId: cellId,
      isFresh: true,
      qualificationStatus: 'qualified',
    });

    const notifications: Array<{ title: string; body: string }> = [];
    const coordinator = new DailyLeadDropCoordinator(
      db,
      jobRepo,
      { wake: vi.fn() } as unknown as ConstructorParameters<typeof DailyLeadDropCoordinator>[2],
      {
        generateDraftsForDailyLeadDrop: vi.fn(async () => ({
          drafts: [{ draft: { id: 'd1', businessId: biz.id } }],
        })),
      } as unknown as ConstructorParameters<typeof DailyLeadDropCoordinator>[3],
      { getStatus: vi.fn() } as unknown as ConstructorParameters<typeof DailyLeadDropCoordinator>[4],
      { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ConstructorParameters<
        typeof DailyLeadDropCoordinator
      >[5],
      () => false,
      undefined,
      undefined,
      (title, body) => notifications.push({ title, body }),
    );

    await coordinator.handleReadyForDrafting({
      dailyRunId: daily.run.id,
      eligibleBusinessIds: [biz.id],
    });

    const updated = dailyRepo.getRunById(daily.run.id);
    // SettingRepository clamps dailyQualifiedTarget to >= 5, so 1 fresh lead marks partial
    expect(updated?.status).toBe('partial');
    expect(updated?.websiteResearchedCount).toBe(4);
    expect(updated?.contactsVerifiedCount).toBe(2);
    expect(updated?.presetId).toBe('website_redesign');
    expect(updated?.notificationSentAt).toBeTruthy();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.title).toBe('Daily Lead Drop Ready');
    expect(notifications[0]?.body).toContain('1 fresh qualified lead(s)');
    expect(notifications[0]?.body).toContain('1 draft(s)');

    // Never triggers Electron GUI notification under Vitest
    expect(showDesktopNotification('Test', 'Suppressed in Vitest')).toBe(false);
  });
});
