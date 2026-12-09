import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assembleEmailFromSlots,
  buildDefaultPlaybookForCustomCategory,
  buildIsolatedFactCard,
  parseDenylistDomains,
} from '../../src/core';
import {
  computeAutoSendPolicyHash,
  computeDraftContentHash,
  evaluateAutoSendAuthorizationGate,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE,
} from '../../src/core/outreach';
import {
  buildDefaultFollowUpSteps,
  evaluateFollowUpEligibility,
} from '../../src/core/outreach/followup-engine';
import { openDatabase, type SqliteDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { AutoSendRepository } from '../../src/db/repo/autosend-repo';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { CampaignRepository } from '../../src/db/repo/campaign-repo';
import { CategoryRepository } from '../../src/db/repo/category-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { CrmRepository } from '../../src/db/repo/crm-repo';
import { DraftRepository, renderHtmlFromPlainBody } from '../../src/db/repo/draft-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { FollowUpRepository } from '../../src/db/repo/followup-repo';
import { OpportunityRepository } from '../../src/db/repo/opportunity-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { SettingRepository } from '../../src/db/repo/setting-repo';
import { ProfileSettingsSchema } from '../../src/shared/schemas';
import { buildGmailAuthorizationUrl } from '../../src/main/gmail/oauth';
import { MainGmailSender } from '../../src/main/gmail/send';
import type { MainSecretVault } from '../../src/main/gmail/token-store';
import { MainAutoSendExecutor } from '../../src/main/outreach/autosend-executor';
import { ScheduledSendRunner } from '../../src/main/outreach/scheduled-send-runner';

const DENYLIST = parseDenylistDomains('facebook.com\n');
const openDbs: SqliteDatabase[] = [];

function createDb(): SqliteDatabase {
  const db = openDatabase({ dbPath: ':memory:' });
  runMigrations(db);
  openDbs.push(db);
  return db;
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
  } as unknown as MainSecretVault;
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe('Milestone 4: Personalization, Gmail Minimal Scope, Mode 3 Auto-Send Lock & Sequences', () => {
  it('greets decision makers by attributed personName and includes service portfolio URL', () => {
    const profile = ProfileSettingsSchema.parse({
      yourName: 'Alex Rivera',
      businessName: 'Studio North',
      physicalAddress: '101 Main St, Coimbatore',
      email: 'alex@studionorth.example',
      writingTone: 'consultative',
      defaultLanguage: 'en',
    });

    const card = buildIsolatedFactCard({
      business: {
        id: 'biz_1',
        displayName: 'Kovai Wood Furnitures',
        categoryCode: 'furniture-stores',
        city: 'Tiruppur',
        countryCode: 'IN',
      },
      websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
      facts: [],
      opportunity: null,
      nowIso: '2026-12-01T10:00:00.000Z',
    });

    const personalDraft = assembleEmailFromSlots({
      slots: {
        prospect_id: 'biz_1',
        subject: 'Website note for Kovai Wood',
        opener: { text: 'I noticed your showroom listings.', fact_id: null },
        bridge: { text: 'Adding direct enquiry buttons often helps visitors.', fact_id: null },
        claims: [],
      },
      factCard: card,
      profile,
      recipientPersonName: 'Senthil Kumar',
      service: {
        name: 'Business Website Design',
        description: 'Mobile sites',
        portfolioUrls: ['https://studionorth.example/work/woodcraft'],
      },
    });

    expect(personalDraft.bodyText).toContain('Hi Senthil Kumar,');
    expect(personalDraft.bodyText).toContain('https://studionorth.example/work/woodcraft');
    expect(personalDraft.bodyText).toContain('Reply STOP to opt out.');

    const teamDraft = assembleEmailFromSlots({
      slots: {
        prospect_id: 'biz_1',
        subject: 'Website note',
        opener: { text: 'I noticed your store listing.', fact_id: null },
        bridge: { text: 'A fast mobile page helps callers.', fact_id: null },
        claims: [],
      },
      factCard: card,
      profile,
      recipientPersonName: null,
    });
    expect(teamDraft.bodyText).toContain('Hi Kovai Wood Furnitures team,');
  });

  it('requests strictly gmail.send by default and adds gmail.readonly only when explicitly enabled', () => {
    const defaultUrl = new URL(
      buildGmailAuthorizationUrl({
        clientId: 'client-123',
        redirectUri: 'http://127.0.0.1:4555/oauth2callback',
        state: 'state1',
        codeChallenge: 'chal1',
      }),
    );
    expect(defaultUrl.searchParams.get('scope')).toBe(GMAIL_SEND_SCOPE);

    const optInUrl = new URL(
      buildGmailAuthorizationUrl({
        clientId: 'client-123',
        redirectUri: 'http://127.0.0.1:4555/oauth2callback',
        state: 'state1',
        codeChallenge: 'chal1',
        includeReadonlyScope: true,
      }),
    );
    const scopes = (optInUrl.searchParams.get('scope') ?? '').split(' ');
    expect(scopes).toContain(GMAIL_SEND_SCOPE);
    expect(scopes).toContain(GMAIL_READONLY_SCOPE);
  });

  it('enforces Mode 3 test-batch gate, frozen snapshot hash auto-suspension, Global Pause & Follow-Up Stop-on-Reply', async () => {
    const db = createDb();
    const settingRepo = new SettingRepository(db);
    const serviceRepo = new ServiceRepository(db);
    const catRepo = new CategoryRepository(db);
    const playbookRepo = new PlaybookRepository(db);
    const campaignRepo = new CampaignRepository(db);
    const businessRepo = new BusinessRepository(db);
    const contactRepo = new ContactPointRepository(db);
    const evidenceRepo = new EvidenceRepository(db);
    const factRepo = new FactRepository(db);
    const oppRepo = new OpportunityRepository(db);
    const crmRepo = new CrmRepository(db);
    const draftRepo = new DraftRepository(db);
    const autoSendRepo = new AutoSendRepository(db);
    const followupRepo = new FollowUpRepository(db);

    settingRepo.updateProfile({
      yourName: 'Alex',
      businessName: 'Studio North',
      physicalAddress: '42 Race Course Road, Coimbatore',
      phone: '+91 422 2200100',
      email: 'alex@studionorth.in',
      emailSignature: '',
      writingTone: 'consultative',
      defaultLanguage: 'en',
      writingStyleSamples: [],
    });
    settingRepo.updateGmailMeta({
      connected: true,
      clientId: 'client-123',
      senderEmail: 'alex@studionorth.in',
      scope: GMAIL_SEND_SCOPE,
      needsReauth: false,
      lastError: null,
    });
    settingRepo.updateOutreachLimitsConfig({
      dailySendCap: 20,
      minSendIntervalSeconds: 120,
      allowedCountries: ['IN'],
    });

    const [svc] = serviceRepo.quickAddPresets(['business_website']);
    playbookRepo.seedDefaultsIfMissing([
      buildDefaultPlaybookForCustomCategory({
        categoryCode: 'textile-manufacturing',
        categoryName: 'Textile/manufacturing',
      }),
    ]);
    const categories = catRepo.listAll().map((c) => ({
      code: c.code,
      name: c.name,
      description: c.description,
      active: c.active,
      osmTags: c.osmTags,
    }));
    const playbooks = playbookRepo.list(categories, serviceRepo.list());

    const campaign = campaignRepo.create(
      {
        name: 'Mode 3 Tiruppur Furniture Test',
        config: {
          locations: [{ country: 'IN', state: 'Tamil Nadu', city: 'Tiruppur' }],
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

    // 1. Refuse Mode 3 before test batch approved
    const fakeGmailFetch = vi.fn(async () =>
      new Response(JSON.stringify({ id: 'msg_m3_01', threadId: 'thr_m3_01' }), { status: 200 }),
    );
    const gmailSender = new MainGmailSender(
      db,
      makeFakeSecretVault(),
      fakeGmailFetch as unknown as typeof fetch,
    );
    const executor = new MainAutoSendExecutor(db, gmailSender);
    const runner = new ScheduledSendRunner(db, gmailSender, undefined, 30_000, executor);

    const snapRes = executor.buildCurrentPolicySnapshot(campaign.id);
    expect(() =>
      autoSendRepo.authorizeCampaign({
        snapshot: snapRes.snapshot,
        testBatchReviewedCount: 1,
        testBatchApproved: false,
        enabled: true,
      }),
    ).toThrow(/Review and approve at least 3 test batch/i);

    // Approve Mode 3 after 3 reviewed emails
    autoSendRepo.authorizeCampaign({
      snapshot: snapRes.snapshot,
      testBatchReviewedCount: 3,
      testBatchApproved: true,
      enabled: true,
    });

    // Seed eligible business in Tiruppur + verified email + approved draft
    businessRepo.ingestCandidatesBatch(
      [
        {
          sourceCode: 'url_list',
          sourceRef: 'url_list:m4:1',
          recordLicence: 'user_provided',
          displayName: 'Kongu Apparel Mills',
          categoryCode: 'textile-manufacturing',
          lat: 11.1085,
          lon: 77.3411,
          address: { locality: 'Tiruppur', countryCode: 'IN' },
          city: 'Tiruppur',
          state: 'Tamil Nadu',
          countryCode: 'IN',
          phoneRaw: '+91 421 2200100',
          websiteRaw: 'https://konguapparel.in',
          emailRaw: 'owner@konguapparel.in',
          notes: null,
          rawPayload: { name: 'Kongu Apparel Mills' },
        },
      ],
      { campaignId: campaign.id, denylistDomains: DENYLIST, fallbackCountryCode: 'IN' },
    );
    const biz = businessRepo.listBusinesses({ campaignId: campaign.id })[0]!;
    const ev = evidenceRepo.append({
      businessId: biz.id,
      kind: 'html_signal',
      url: 'https://konguapparel.in',
      observedAt: '2026-12-01T04:00:00.000Z',
      value: { page: 'team' },
      collectorVersion: 'test/1.0',
    });
    const contact = contactRepo.upsertContact({
      businessId: biz.id,
      type: 'email',
      value: 'owner@konguapparel.in',
      valueNorm: 'owner@konguapparel.in',
      sourceEvidenceId: ev.id,
      verificationLevel: 'published_on_official_site',
      personName: 'Arjun Moorthy',
      roleDesignation: 'Director',
    });
    const fact = factRepo.recordFact({
      businessId: biz.id,
      key: 'official_website_url',
      value: 'https://konguapparel.in',
      evidenceIds: [ev.id],
      confirmedBy: 'human',
      sourceRank: 1,
    });
    expect(fact).not.toBeNull();
    oppRepo.syncBusinessOpportunities(biz.id, [
      {
        code: 'svc_business_website_no_site',
        title: 'Launch website',
        problemText: 'Improve customer reach',
        serviceId: svc!.id,
        serviceCode: svc!.code,
        evidenceFactIds: [fact!.id],
        evidenceIds: [ev.id],
        inferred: false,
        confidence: 'high',
        confidenceReason: 'Observed fact',
        missingInfo: [],
        angle: 'owned_web_presence',
        playbookCategory: 'textile-manufacturing',
        playbookVersion: 1,
        inputFingerprint: 'fp_m4_1',
      },
    ]);

    const bodyText =
      'Hi Arjun Moorthy,\n\nWe reviewed your official listing at https://konguapparel.in and thought a fast mobile inquiry page could help.\n\nAlex\nStudio North\n42 Race Course Road, Coimbatore\nReply STOP to opt out.';
    const bodyHtml = renderHtmlFromPlainBody(bodyText);
    const subject = 'Quick web note for Kongu Apparel';
    const draft = draftRepo.savePreparedDraft({
      prepared: {
        businessId: biz.id,
        campaignId: campaign.id,
        opportunityId: null,
        contactPointId: contact.id,
        toEmail: contact.value,
        tone: 'consultative',
        language: 'en',
        subject,
        bodyText,
        bodyHtml,
        contentHash: computeDraftContentHash(subject, bodyText, bodyHtml, contact.value),
        source: 'template_fallback',
        modelUsed: 'template',
        status: 'DRAFT',
        claims: [],
        conclusion: {
          businessId: biz.id,
          opportunityId: null,
          provider: 'template',
          model: 'template',
          promptVersion: 'v1',
          conclusionType: 'template_fallback',
          payloadJson: '{}',
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: 1,
          cacheHit: false,
        },
        factIdsCited: [],
        warnings: [],
      },
      aiConclusionId: null,
    });
    crmRepo.recordPhase5LifecycleEvent(biz.id, {
      kind: 'draft_generated',
      draftId: draft.id,
      subject,
      modelUsed: 'template',
    });
    draftRepo.approveDraft(draft.id, settingRepo.getProfile()!);

    // Save active 2-step pre-approved follow-up sequence
    followupRepo.saveAndApproveSequence({
      campaignId: campaign.id,
      name: '2-Step Polite Check-in',
      steps: buildDefaultFollowUpSteps('Studio North'),
      active: true,
    });

    // Global Pause Switch blocks all Mode 3 sends!
    settingRepo.setGlobalSendingPaused(true);
    const pausedTick = await runner.tick('2026-12-01T04:30:00.000Z'); // 10:00 IST (inside 09:30–11:30 window)
    expect(pausedTick.sent).toBe(0);
    expect(fakeGmailFetch).toHaveBeenCalledTimes(0);

    // Resume sending -> sends exactly inside 10:00 IST (04:30 UTC) and enrolls follow-up!
    settingRepo.setGlobalSendingPaused(false);
    const activeTick = await runner.tick('2026-12-01T04:30:00.000Z');
    expect(activeTick.sent).toBe(0); // runner.tick triggers executor.tick() first which already sends it cleanly!
    expect(fakeGmailFetch).toHaveBeenCalledTimes(1);

    const logs = autoSendRepo.listLogs(campaign.id);
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ decision: 'sent', businessId: biz.id }),
      ]),
    );
    expect(followupRepo.listEnrollmentsForCampaign(campaign.id)).toHaveLength(1);

    // Stop-on-reply immediately halts follow-up sequence cleanly!
    const stopRes = evaluateFollowUpEligibility({
      globalPauseAllSending: false,
      sequenceActive: true,
      sequenceApprovedByHuman: true,
      hasReplied: true,
      emailSuppressed: false,
      businessDoNotContact: false,
      currentStep: 1,
      steps: buildDefaultFollowUpSteps('Studio North'),
      lastSentAtIso: '2026-12-01T04:30:00.000Z',
      nowIso: '2026-12-06T04:30:00.000Z',
    });
    expect(stopRes.eligible).toBe(false);
    expect(stopRes.nextStatus).toBe('stopped_reply');

    // Editing sender physical address after authorization auto-suspends Mode 3 on next tick!
    settingRepo.updateProfile({
      yourName: 'Alex',
      businessName: 'Studio North',
      physicalAddress: '999 New Street, Chennai',
      phone: '+91 422 2200100',
      email: 'alex@studionorth.in',
      emailSignature: '',
      writingTone: 'consultative',
      defaultLanguage: 'en',
      writingStyleSamples: [],
    });
    const postEditTick = await executor.tick('2026-12-01T04:35:00.000Z');
    expect(postEditTick.suspended).toBe(1);
    const afterSuspendAuth = autoSendRepo.getByCampaign(campaign.id);
    expect(afterSuspendAuth?.enabled).toBe(false);
    expect(afterSuspendAuth?.suspendedReason).toMatch(/changed after authorization/i);

    // Verify pure gate function hash check
    const mismatchedHash = computeAutoSendPolicyHash({
      ...snapRes.snapshot,
      dailyCap: 15,
    });
    const gateCheck = evaluateAutoSendAuthorizationGate(
      {
        enabled: true,
        suspendedReason: null,
        policySnapshotHash: snapRes.hash,
        testBatchRequiredCount: 3,
        testBatchReviewedCount: 3,
        testBatchApproved: true,
        authorizedByHumanAt: '2026-12-01T00:00:00.000Z',
      },
      mismatchedHash,
      false,
    );
    expect(gateCheck.allowed).toBe(false);
    expect(gateCheck.shouldAutoSuspend).toBe(true);
  });
});
