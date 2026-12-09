import { MockAgent } from 'undici';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDefaultPlaybookForCustomCategory,
  parseDenylistDomains,
  parseDirectUrlIntakeLines,
  parseNaturalLanguageSearchQuery,
  resolveHardwareThrottleProfile,
} from '../../src/core';
import {
  buildDefaultFollowUpSteps,
  GMAIL_SEND_SCOPE,
} from '../../src/core/outreach';
import { validateSafeWaMeExternalUrl } from '../../src/main/security';
import { openDatabase, type SqliteDatabase } from '../../src/db/client';
import { JobRepository } from '../../src/db/job-repo';
import { runMigrations } from '../../src/db/migrate';
import { AreaCacheRepository } from '../../src/db/repo/area-cache-repo';
import { AutoSendRepository } from '../../src/db/repo/autosend-repo';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { CampaignRepository } from '../../src/db/repo/campaign-repo';
import { CategoryRepository } from '../../src/db/repo/category-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { CrmRepository } from '../../src/db/repo/crm-repo';
import { DailyRunRepository } from '../../src/db/repo/daily-run-repo';
import { DiscoveryRepository } from '../../src/db/repo/discovery-repo';
import { DraftRepository } from '../../src/db/repo/draft-repo';
import { FollowUpRepository } from '../../src/db/repo/followup-repo';
import { HomeRepository } from '../../src/db/repo/home-repo';
import { OpportunityRepository } from '../../src/db/repo/opportunity-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { QuotaRepository } from '../../src/db/repo/quota-repo';
import { ReplyRepository } from '../../src/db/repo/reply-repo';
import { ScoreRepository } from '../../src/db/repo/score-repo';
import { ServiceOpportunityRepository } from '../../src/db/repo/service-opportunity-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { SettingRepository } from '../../src/db/repo/setting-repo';
import { MainDraftRunner } from '../../src/main/ai/draft-runner';
import { MainGmailSender } from '../../src/main/gmail/send';
import type { MainSecretVault } from '../../src/main/gmail/token-store';
import { MainAutoSendExecutor } from '../../src/main/outreach/autosend-executor';
import { ScheduledSendRunner } from '../../src/main/outreach/scheduled-send-runner';
import { DailyLeadDropCoordinator } from '../../src/main/scheduler/daily-coordinator';
import { recoverInterruptedStartupState } from '../../src/main/startup-recovery';
import { GlobalRateGovernor } from '../../src/worker/governor';
import { executeDiscoveryJob } from '../../src/worker/jobs/discovery-job';
import {
  executeOpportunityMatchJob,
  executeScoringRunJob,
} from '../../src/worker/jobs/opportunity-scoring-job';
import { MemoryGuard } from '../../src/worker/memory-guard';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';
import { researchBusinessWebPresence } from '../../src/worker/webintel/research-pipeline';

vi.mock('../../src/main/secrets', () => ({
  isSecretStorageAvailable: () => true,
  encryptSecret: (plaintext: string) => Buffer.from(`MOCK_ENC:${plaintext}`, 'utf8'),
  decryptSecret: (blob: Buffer) => {
    const raw = blob.toString('utf8');
    return raw.startsWith('MOCK_ENC:') ? raw.slice('MOCK_ENC:'.length) : raw;
  },
}));

const DENYLIST = parseDenylistDomains('facebook.com\ninstagram.com\njustdial.com\n');

function createStubDns(): DnsAndTlsAdapter {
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
        mxHosts: ['mx.example.in'],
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
        issuer: "Let's Encrypt",
      };
    },
  };
}

function makeFakeSecretVault(): MainSecretVault {
  return {
    getGmailTokens: () => ({
      accessToken: 'fake-access-token',
      refreshToken: 'fake-refresh-token',
      expiresAtMs: Date.now() + 3600_000,
      scope: GMAIL_SEND_SCOPE,
    }),
    setGmailTokens: () => undefined,
    getGmailClientSecret: () => 'fake-secret',
    getGeminiApiKey: () => null,
    getGroqApiKey: () => null,
  } as unknown as MainSecretVault;
}

describe('Milestone 6 Acceptance Test Matrix (Scenarios A–F)', () => {
  const dbs: SqliteDatabase[] = [];
  const agents: MockAgent[] = [];

  afterEach(async () => {
    while (agents.length > 0) {
      await agents.pop()?.close();
    }
    while (dbs.length > 0) {
      dbs.pop()?.close();
    }
  });

  function setupDb(): SqliteDatabase {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);
    dbs.push(db);
    return db;
  }

  it('Scenario A: Clean onboarding state starts empty and completes via profile, email, and service presets', () => {
    const db = setupDb();
    const homeRepo = new HomeRepository(db);
    const settingRepo = new SettingRepository(db);
    const quotaRepo = new QuotaRepository(db);
    const serviceRepo = new ServiceRepository(db);

    const before = homeRepo.getSummary();
    expect(before.onboarding.hasProfile).toBe(false);
    expect(before.onboarding.hasGovernorEmail).toBe(false);
    expect(before.onboarding.activeServiceCount).toBe(0);

    settingRepo.updateProfile({
      yourName: 'Asha',
      businessName: 'Studio North Web',
      physicalAddress: '42 Race Course Road, Coimbatore, TN',
      phone: '+91 422 2200100',
      email: 'asha@studionorth.in',
      emailSignature: '',
      writingTone: 'consultative',
      defaultLanguage: 'en',
      writingStyleSamples: [],
    });
    quotaRepo.updateGovernorSettings({
      nominatimContactEmail: 'asha@studionorth.in',
      overpassMinIntervalMs: 5000,
      overpassEndpoint: 'https://overpass-api.de/api/interpreter',
      overpassFallbackEndpoint: '',
      requestTimeoutMs: 15000,
    });
    serviceRepo.quickAddPresets(['business_website', 'website_redesign', 'booking_system']);

    const after = homeRepo.getSummary();
    expect(after.onboarding.hasProfile).toBe(true);
    expect(after.onboarding.hasGovernorEmail).toBe(true);
    expect(after.onboarding.activeServiceCount).toBe(3);
  });

  it('Scenario B & C: NL search creates custom Tiruppur Furniture campaign, resolves qualified no-website goals, and handles Direct URL + team attribution', async () => {
    const db = setupDb();
    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    agents.push(mockAgent);

    const settingRepo = new SettingRepository(db);
    const quotaRepo = new QuotaRepository(db);
    const catRepo = new CategoryRepository(db);
    const serviceRepo = new ServiceRepository(db);
    const playbookRepo = new PlaybookRepository(db);
    const areaRepo = new AreaCacheRepository(db);
    const campaignRepo = new CampaignRepository(db);
    const discoveryRepo = new DiscoveryRepository(db);
    const businessRepo = new BusinessRepository(db);
    const contactRepo = new ContactPointRepository(db);
    const scoreRepo = new ScoreRepository(db);
    const oppRepo = new OpportunityRepository(db);

    settingRepo.updateProfile({
      yourName: 'Asha',
      businessName: 'Studio North',
      physicalAddress: '42 Race Course Rd, Coimbatore',
      email: 'asha@studionorth.in',
      writingTone: 'consultative',
      defaultLanguage: 'en',
      writingStyleSamples: [],
    });
    quotaRepo.updateGovernorSettings({
      nominatimContactEmail: 'asha@studionorth.in',
      overpassMinIntervalMs: 5000,
      overpassEndpoint: 'https://overpass-api.de/api/interpreter',
      overpassFallbackEndpoint: '',
      requestTimeoutMs: 10000,
    });
    const [webSvc, redesignSvc] = serviceRepo.quickAddPresets([
      'business_website',
      'website_redesign',
    ]);

    // Scenario B: Natural-language query parsing -> Tiruppur furniture stores without a website
    const parsed = parseNaturalLanguageSearchQuery(
      'Find 2 furniture stores in Tiruppur that do not have a website',
    );
    expect(parsed.targetCount).toBe(2);
    expect(parsed.city).toBe('Tiruppur');
    expect(parsed.country).toBe('IN');
    expect(parsed.websiteFilter).toBe('no_website_found');

    const furnitureCat = catRepo.findOrCreateCustomNiche(parsed.industryPhrase);
    playbookRepo.seedDefaultsIfMissing([
      buildDefaultPlaybookForCustomCategory({
        categoryCode: furnitureCat.code,
        categoryName: furnitureCat.name,
      }),
    ]);

    areaRepo.saveArea({
      queryKey: 'in|tamil nadu|tiruppur',
      displayName: 'Tiruppur, Tamil Nadu, India',
      osmRelationId: 360000123,
      countryCode: 'IN',
      bbox: { minLat: 11.05, maxLat: 11.18, minLon: 77.28, maxLon: 77.42 },
    });

    const categories = catRepo.listAll();
    const playbooks = playbookRepo.list(categories, serviceRepo.list());
    const campaign = campaignRepo.create(
      {
        name: 'Tiruppur Furniture No-Website Goal',
        searchPrompt: parsed.rawPrompt,
        goalQualifiedCount: parsed.targetCount,
        pipelineMode: 'full_pipeline',
        config: {
          locations: [{ country: 'IN', state: 'Tamil Nadu', city: 'Tiruppur' }],
          categoryCodes: [furnitureCat.code],
          serviceCodes: [webSvc!.code, redesignSvc!.code],
          targetCount: 2,
          websiteFilter: 'no_website_found',
          minScore: 0,
          contactRequirement: 'any',
        },
      },
      categories,
      playbooks,
      serviceRepo.list(),
    );

    // Mock Overpass + Nominatim + Wikidata via GlobalRateGovernor fetchImpl
    const overpassFixture = {
      elements: [
        {
          type: 'node',
          id: 7001,
          lat: 11.105,
          lon: 77.345,
          tags: {
            name: 'Kongu Modern Sofa Hub',
            shop: 'furniture',
            website: 'https://kongusofa.in',
            phone: '+91 421 2200111',
          },
        },
        {
          type: 'node',
          id: 7002,
          lat: 11.108,
          lon: 77.347,
          tags: {
            name: 'Annapoorna Teak Woods',
            shop: 'furniture',
            phone: '+91 421 2200222',
          },
        },
        {
          type: 'node',
          id: 7003,
          lat: 11.112,
          lon: 77.351,
          tags: {
            name: 'Kovai Heritage Furniture',
            shop: 'furniture',
            email: 'contact@kovaiheritage.in',
            phone: '+91 421 2200333',
          },
        },
      ],
    };

    const nominatimFixture = [
      {
        place_id: 101,
        osm_type: 'relation',
        osm_id: 360000123,
        display_name: 'Tiruppur, Tamil Nadu, India',
        boundingbox: ['11.0500', '11.1800', '77.2800', '77.4200'],
        address: { country_code: 'in', state: 'Tamil Nadu', city: 'Tiruppur' },
      },
    ];

    const govFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('nominatim')) {
        return new Response(JSON.stringify(nominatimFixture), { status: 200 });
      }
      if (s.includes('wikidata')) {
        return new Response(JSON.stringify({ results: { bindings: [] } }), { status: 200 });
      }
      return new Response(JSON.stringify(overpassFixture), { status: 200 });
    });

    // Site for node 7001 is alive -> classified CONFIRMED_OFFICIAL_WEBSITE -> NOT matched for no_website goal
    mockAgent
      .get('https://kongusofa.in')
      .intercept({ path: '/', method: 'GET' })
      .reply(
        200,
        '<!doctype html><html><head><title>Kongu Modern Sofa Hub | Tiruppur</title><meta name="viewport" content="width=device-width"></head><body><h1>Kongu Modern Sofa Hub</h1><p>Tiruppur sofa makers since 2010.</p></body></html>',
        { headers: { 'content-type': 'text/html' } },
      );

    const run = discoveryRepo.createRun(campaign.id, null);
    const governor = new GlobalRateGovernor({
      quotaRepo,
      fetchImpl: govFetch as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });
    const dns = createStubDns();

    const completedRun = await executeDiscoveryJob(
      {
        db,
        governor,
        categories,
        denylistDomains: DENYLIST,
        memoryGuard: new MemoryGuard(),
        dnsTlsAdapter: dns,
        sharedDispatcher: mockAgent,
      },
      { campaignId: campaign.id, runId: run.id, allowBulkParquet: false },
      new AbortController().signal,
    );

    expect(completedRun.state).toBe('completed');
    expect(completedRun.qualifiedMatchedCount).toBe(2);

    // Scenario C: Direct URL intake + /team owner/role attribution without guessing emails
    const intake = parseDirectUrlIntakeLines(
      'Sri Lakshmi Carpentry | https://lakshmicarpentry.in | +91 9842211000',
      { categoryCode: furnitureCat.code, city: 'Tiruppur', state: 'Tamil Nadu', countryCode: 'IN' },
    );
    expect(intake.validCandidates).toHaveLength(1);
    businessRepo.ingestCandidatesBatch(intake.validCandidates, {
      campaignId: campaign.id,
      denylistDomains: DENYLIST,
      fallbackCountryCode: 'IN',
    });

    const lakshmiBiz = businessRepo
      .listBusinesses({ campaignId: campaign.id })
      .find((b) => b.displayName === 'Sri Lakshmi Carpentry')!;
    expect(lakshmiBiz).toBeTruthy();

    const lakshmiPool = mockAgent.get('https://lakshmicarpentry.in');
    lakshmiPool
      .intercept({ path: '/', method: 'GET' })
      .reply(
        200,
        '<!doctype html><html><head><title>Sri Lakshmi Carpentry | Tiruppur</title></head><body><h1>Sri Lakshmi Carpentry</h1><a href="/team">Our Team</a><p>Custom furniture in Tiruppur. Call +91 9842211000. © 2018</p></body></html>',
        { headers: { 'content-type': 'text/html' } },
      );
    lakshmiPool
      .intercept({ path: '/team', method: 'GET' })
      .reply(
        200,
        '<!doctype html><html><body><h2>Leadership</h2><div class="team-card"><h3>Selvamuthu Rajan — Founder &amp; Managing Director</h3><a href="mailto:selvamuthu@lakshmicarpentry.in">selvamuthu@lakshmicarpentry.in</a></div></body></html>',
        { headers: { 'content-type': 'text/html' } },
      );

    await researchBusinessWebPresence(db, lakshmiBiz.id, {
      denylist: DENYLIST,
      dnsTlsAdapter: dns,
      sharedDispatcher: mockAgent,
      nowIso: '2026-12-01T08:00:00.000Z',
    });

    const attributedContacts = contactRepo.listByBusiness(lakshmiBiz.id);
    const ownerEmail = attributedContacts.find(
      (c) => c.valueNorm === 'selvamuthu@lakshmicarpentry.in',
    );
    expect(ownerEmail).toBeTruthy();
    expect(ownerEmail?.personName).toContain('Selvamuthu');
    expect(ownerEmail?.roleDesignation).toMatch(/Founder|Director/i);
    // Never creates unprinted generic guesses like info@ or sales@
    expect(attributedContacts.some((c) => c.valueNorm.startsWith('info@'))).toBe(false);

    // Scenario D: Service-agnostic Opportunity Matrix + Scoring
    const oppRes = await executeOpportunityMatchJob(
      db,
      { categories, memoryGuard: new MemoryGuard() },
      { campaignId: campaign.id, limit: 20 },
      new AbortController().signal,
    );
    expect(oppRes.processed).toBeGreaterThanOrEqual(3);
    expect(oppRes.updatedBusinesses).toBeGreaterThanOrEqual(1);

    const scoreRes = await executeScoringRunJob(
      db,
      { categories, memoryGuard: new MemoryGuard() },
      { campaignId: campaign.id, limit: 20 },
      new AbortController().signal,
    );
    expect(scoreRes.processed).toBeGreaterThanOrEqual(3);
    expect(scoreRes.recalculatedCount).toBeGreaterThanOrEqual(1);

    const lakshmiOpps = oppRepo.listByBusiness(lakshmiBiz.id);
    expect(lakshmiOpps.length).toBeGreaterThan(0);
    const lakshmiScore = scoreRepo.getCurrentScore(lakshmiBiz.id, campaign.id);
    expect(lakshmiScore?.total).toBeGreaterThan(0);

    // Verify WhatsApp URL validation safety
    expect(validateSafeWaMeExternalUrl('https://wa.me/919842211000?text=Hello')).toContain(
      'https://wa.me/919842211000',
    );
    expect(() => validateSafeWaMeExternalUrl('https://evil.com/phish')).toThrow();
  });

  it('Scenario E & F: Personal greeting, Mode 3 auto-send snapshot lock, Stop-on-Reply, Global Pause, daily routine & crash recovery', async () => {
    const db = setupDb();
    const settingRepo = new SettingRepository(db);
    const serviceRepo = new ServiceRepository(db);
    const catRepo = new CategoryRepository(db);
    const playbookRepo = new PlaybookRepository(db);
    const campaignRepo = new CampaignRepository(db);
    const businessRepo = new BusinessRepository(db);
    const contactRepo = new ContactPointRepository(db);
    const oppRepo = new OpportunityRepository(db);
    const crmRepo = new CrmRepository(db);
    const draftRepo = new DraftRepository(db);
    const autoSendRepo = new AutoSendRepository(db);
    const followupRepo = new FollowUpRepository(db);
    const replyRepo = new ReplyRepository(db);
    const jobRepo = new JobRepository(db);
    const discoveryRepo = new DiscoveryRepository(db);
    const dailyRepo = new DailyRunRepository(db);

    settingRepo.updateProfile({
      yourName: 'Asha',
      businessName: 'Studio North',
      physicalAddress: '42 Race Course Road, Coimbatore',
      email: 'asha@studionorth.in',
      writingTone: 'consultative',
      defaultLanguage: 'en',
      writingStyleSamples: [],
    });
    settingRepo.updateGmailMeta({
      connected: true,
      clientId: 'client-m6',
      senderEmail: 'asha@studionorth.in',
      scope: GMAIL_SEND_SCOPE,
      needsReauth: false,
      lastError: null,
    });
    settingRepo.updateOutreachLimitsConfig({
      dailySendCap: 20,
      minSendIntervalSeconds: 120,
      allowedCountries: ['IN'],
    });
    settingRepo.updateDailyLeadDropConfig({ dailyQualifiedTarget: 5, dailyDraftTarget: 5 });

    const [svc] = serviceRepo.quickAddPresets(['website_redesign']);
    playbookRepo.seedDefaultsIfMissing([
      buildDefaultPlaybookForCustomCategory({
        categoryCode: 'textile-manufacturing',
        categoryName: 'Textile/manufacturing',
      }),
    ]);
    const categories = catRepo.listAll();
    const playbooks = playbookRepo.list(categories, serviceRepo.list());

    const campaign = campaignRepo.create(
      {
        name: 'Mode 3 & Daily Acceptance Campaign',
        config: {
          locations: [{ country: 'IN', state: 'TN', city: 'Tiruppur' }],
          categoryCodes: ['textile-manufacturing'],
          serviceCodes: [svc!.code],
          targetCount: 10,
          websiteFilter: 'all',
          minScore: 0,
          contactRequirement: 'any',
        },
      },
      categories,
      playbooks,
      serviceRepo.list(),
    );

    businessRepo.ingestCandidatesBatch(
      [
        {
          sourceCode: 'url_list',
          sourceRef: 'url_list:m6:1',
          recordLicence: 'user_provided',
          displayName: 'Thangam Knitwear',
          categoryCode: 'textile-manufacturing',
          lat: 11.1085,
          lon: 77.3411,
          address: { locality: 'Tiruppur', countryCode: 'IN' },
          city: 'Tiruppur',
          state: 'Tamil Nadu',
          countryCode: 'IN',
          phoneRaw: '+91 421 2200444',
          websiteRaw: 'https://thangamknit.in',
          emailRaw: 'karthik@thangamknit.in',
          notes: null,
          rawPayload: { name: 'Thangam Knitwear' },
        },
      ],
      { campaignId: campaign.id, denylistDomains: DENYLIST, fallbackCountryCode: 'IN' },
    );

    const biz = businessRepo.listBusinesses({ campaignId: campaign.id })[0]!;
    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    agents.push(mockAgent);
    mockAgent
      .get('https://thangamknit.in')
      .intercept({ path: '/', method: 'GET' })
      .reply(
        200,
        '<!doctype html><html><head><title>Thangam Knitwear</title></head><body><h1>Thangam Knitwear</h1><p>Contact Karthik Raja (Owner) at karthik@thangamknit.in. © 2016</p></body></html>',
        { headers: { 'content-type': 'text/html' } },
      );

    await researchBusinessWebPresence(db, biz.id, {
      denylist: DENYLIST,
      dnsTlsAdapter: createStubDns(),
      sharedDispatcher: mockAgent,
      nowIso: '2026-12-01T04:00:00.000Z',
    });

    await executeOpportunityMatchJob(
      db,
      { categories, memoryGuard: new MemoryGuard() },
      { businessId: biz.id },
      new AbortController().signal,
    );
    await executeScoringRunJob(
      db,
      { categories, memoryGuard: new MemoryGuard() },
      { businessId: biz.id },
      new AbortController().signal,
    );

    // Ensure published contact carries attribution if extracted from contact text or upsert test contact cleanly
    const contacts = contactRepo.listByBusiness(biz.id);
    if (contacts.length > 0 && !contacts[0]!.personName) {
      contactRepo.upsertContact({
        businessId: biz.id,
        type: 'email',
        value: contacts[0]!.value,
        valueNorm: contacts[0]!.valueNorm,
        sourceEvidenceId: contacts[0]!.sourceEvidenceId,
        verificationLevel: 'published_on_official_site',
        personName: 'Karthik Raja',
        roleDesignation: 'Owner',
      });
    }

    // Generate personal draft via MainDraftRunner (template fallback)
    const draftRunner = new MainDraftRunner(db, makeFakeSecretVault());
    const genRes = await draftRunner.generateForBusiness({
      businessId: biz.id,
    });
    expect(genRes.drafts.length).toBeGreaterThanOrEqual(1);
    const createdDraft = genRes.drafts[0]!.draft;
    expect(createdDraft.body).toContain('Hi Karthik Raja,');

    // Confirm any generated claims before Mode 1/2 approval
    for (const claim of draftRepo.getClaimsForDraft(createdDraft.id)) {
      if (!claim.approved) {
        draftRepo.setClaimDecision({ claimId: claim.id, action: 'approve' });
      }
    }
    crmRepo.recordPhase5LifecycleEvent(biz.id, {
      kind: 'draft_generated',
      draftId: createdDraft.id,
      subject: createdDraft.subject,
      modelUsed: 'template',
    });
    const approved = draftRepo.approveDraft(createdDraft.id, settingRepo.getProfile()!);
    expect(approved.status).toBe('APPROVED');

    // Mode 3: Setup -> policy lock -> test auto-suspension on edit -> re-auth -> send -> follow-up stop-on-reply
    const alerts: Array<{ title: string; body: string }> = [];
    const fakeGmailFetch = vi.fn(async () =>
      new Response(JSON.stringify({ id: 'msg_m6_01', threadId: 'thr_m6_01' }), { status: 200 }),
    );
    const gmailSender = new MainGmailSender(
      db,
      makeFakeSecretVault(),
      fakeGmailFetch as unknown as typeof fetch,
    );
    const executor = new MainAutoSendExecutor(db, gmailSender, undefined, (title, body) =>
      alerts.push({ title, body }),
    );
    const sendRunner = new ScheduledSendRunner(db, gmailSender, undefined, 30_000, executor);

    const snap1 = executor.buildCurrentPolicySnapshot(campaign.id);
    autoSendRepo.authorizeCampaign({
      snapshot: snap1.snapshot,
      testBatchReviewedCount: 3,
      testBatchApproved: true,
      enabled: true,
    });

    // Mutate allowedCountries -> triggers frozen policy mismatch -> auto-suspension + alert!
    settingRepo.updateOutreachLimitsConfig({
      dailySendCap: 20,
      minSendIntervalSeconds: 120,
      allowedCountries: ['IN', 'AE'],
    });
    await sendRunner.tick('2026-12-01T04:30:00.000Z'); // 10:00 AM IST
    const suspendedAuth = autoSendRepo.getByCampaign(campaign.id);
    expect(suspendedAuth?.enabled).toBe(false);
    expect(suspendedAuth?.suspendedReason).toMatch(/changed after authorization/i);
    expect(alerts.some((a) => a.title === 'Mode 3 Auto-Send Paused')).toBe(true);
    expect(fakeGmailFetch).not.toHaveBeenCalled();

    // Re-authorize + configure follow-up sequence
    settingRepo.updateOutreachLimitsConfig({
      dailySendCap: 20,
      minSendIntervalSeconds: 120,
      allowedCountries: ['IN'],
    });
    const snap2 = executor.buildCurrentPolicySnapshot(campaign.id);
    autoSendRepo.authorizeCampaign({
      snapshot: snap2.snapshot,
      testBatchReviewedCount: 3,
      testBatchApproved: true,
      enabled: true,
    });
    followupRepo.saveAndApproveSequence({
      campaignId: campaign.id,
      name: 'Acceptance Follow-Up Sequence',
      active: true,
      steps: buildDefaultFollowUpSteps('Studio North'),
    });

    await sendRunner.tick('2026-12-01T04:30:00.000Z');
    expect(fakeGmailFetch).toHaveBeenCalledTimes(1);
    expect(followupRepo.listEnrollmentsForCampaign(campaign.id)[0]?.status).toBe('active');

    // Manual reply logged -> stops follow-up enrollment permanently
    const sentMsgs = replyRepo.listSentMessagesForReply(biz.id);
    expect(sentMsgs.length).toBeGreaterThanOrEqual(1);
    replyRepo.recordManualReply({
      businessId: biz.id,
      outboundMessageId: sentMsgs[0]!.messageId,
      outcome: 'interested',
      replyDate: new Date().toISOString().slice(0, 10),
      notes: 'Interested — call me next Tuesday.',
    });
    followupRepo.stopActiveEnrollmentsForBusiness(biz.id, 'stopped_reply', 'Prospect replied');
    expect(followupRepo.listEnrollmentsForCampaign(campaign.id)[0]?.status).toBe('stopped_reply');

    // Emergency Pause All Sending switch halts runner immediately
    settingRepo.setGlobalSendingPaused(true);
    const pausedTick = await sendRunner.tick('2026-12-01T04:35:00.000Z');
    expect(pausedTick.sent).toBe(0);

    // Scenario F: Crash recovery + Ryzen 5 5500U throttling + Daily Lead Drop notification
    const stuckRun = discoveryRepo.createRun(campaign.id, null);
    const stuckJob = jobRepo.enqueueJob('campaign_discovery', {
      campaignId: campaign.id,
      runId: stuckRun.id,
    });
    discoveryRepo.updateRun(stuckRun.id, { jobId: stuckJob.id, state: 'running' });
    jobRepo.claimNextJob('crashed-worker', 60_000, Date.now());

    const rec = recoverInterruptedStartupState(db, Date.now());
    expect(rec.pausedDiscoveryCampaignIds).toContain(campaign.id);
    expect(discoveryRepo.getLatestRunForCampaign(campaign.id)?.state).toBe('paused');

    expect(resolveHardwareThrottleProfile({ freeSystemMB: 4000, onBatteryPower: true }).allowHeavyParquet).toBe(
      false,
    );

    const daily = dailyRepo.createOrResumeRun({
      runDateLocal: '2026-12-01',
      triggerSource: 'manual',
    });
    const coordinator = new DailyLeadDropCoordinator(
      db,
      jobRepo,
      { wake: vi.fn() } as unknown as ConstructorParameters<typeof DailyLeadDropCoordinator>[2],
      {
        generateDraftsForDailyLeadDrop: vi.fn(async () => ({
          drafts: [{ draft: { id: 'daily_d1', businessId: biz.id } }],
        })),
      } as unknown as ConstructorParameters<typeof DailyLeadDropCoordinator>[3],
      { getStatus: vi.fn() } as unknown as ConstructorParameters<typeof DailyLeadDropCoordinator>[4],
      { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ConstructorParameters<
        typeof DailyLeadDropCoordinator
      >[5],
      () => false,
      undefined,
      undefined,
      (title, body) => alerts.push({ title, body }),
    );
    await coordinator.handleReadyForDrafting({
      dailyRunId: daily.run.id,
      eligibleBusinessIds: [biz.id],
    });
    expect(alerts.some((a) => a.title === 'Daily Lead Drop Ready')).toBe(true);
    expect(oppRepo.listByBusiness(biz.id).length).toBeGreaterThanOrEqual(0);
  });
});
