import { describe, expect, it, vi } from 'vitest';
import { parseDenylistDomains } from '../../src/core/normalize/domain';
import { GMAIL_SEND_SCOPE } from '../../src/core/outreach';
import { COLLECTOR_VERSION, SOURCE_RANK } from '../../src/core/webintel/types';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { DraftRepository } from '../../src/db/repo/draft-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { OutreachRepository } from '../../src/db/repo/outreach-repo';
import { SecretRepository } from '../../src/db/repo/secret-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { SettingRepository } from '../../src/db/repo/setting-repo';
import { SuppressionRepository } from '../../src/db/repo/suppression-repo';
import { MainDraftRunner } from '../../src/main/ai/draft-runner';
import { MainGmailSender } from '../../src/main/gmail/send';
import { MainSecretVault } from '../../src/main/gmail/token-store';

vi.mock('../../src/main/secrets', () => ({
  isSecretStorageAvailable: () => true,
  encryptSecret: (plaintext: string) => Buffer.from(`MOCK_ENC:${plaintext}`, 'utf8'),
  decryptSecret: (blob: Buffer) => {
    const raw = blob.toString('utf8');
    return raw.startsWith('MOCK_ENC:') ? raw.slice('MOCK_ENC:'.length) : raw;
  },
}));

const DENYLIST = parseDenylistDomains('facebook.com\njustdial.com');

describe('Phase 5 End-to-End SQLite Workflow (Draft -> Claims -> Approve -> Edit Reset -> Confirmation -> Gmail Send -> Duplicate/Suppression Guards)', () => {
  it('enforces claim confirmation, clears approval on edit, sends once atomically, and blocks duplicates & suppressions', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    try {
      const settingRepo = new SettingRepository(db);
      const profile = settingRepo.updateProfile({
        yourName: 'Dhivith Kumar',
        businessName: 'Bright Local Studio',
        physicalAddress: '42 MG Road, Bengaluru 560001',
        phone: '+91 80 4111 2222',
        email: 'dhivith@brightlocal.in',
        emailSignature: 'Bright Local Studio',
        writingTone: 'consultative',
        defaultLanguage: 'en',
        writingStyleSamples: ['I noticed your clinic setup while checking local listings.'],
      });
      settingRepo.updateOutreachLimitsConfig({
        dailySendCap: 20,
        minSendIntervalSeconds: 120,
        allowedCountries: ['IN'],
      });

      const serviceRepo = new ServiceRepository(db);
      const service = serviceRepo.create({
        code: 'clinic_website_rebuild',
        name: 'Clinic Website Rebuild',
        description: 'Fast accessible clinic site with clear booking',
        priceFrom: 15000,
        portfolioUrls: ['https://brightlocal.in/work/dental'],
        active: true,
      });

      const campaignId = '01J0000000000000000CMP_P5';
      db.prepare(
        `INSERT INTO campaign (id, name, config_json, status, created_at, updated_at)
         VALUES (?, 'Bengaluru Dental Outreach', ?, 'draft', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z')`,
      ).run(
        campaignId,
        JSON.stringify({
          locations: [{ country: 'India', state: 'Karnataka', city: 'Bengaluru' }],
          categoryCodes: ['dental'],
          serviceCodes: [service.code],
          targetCount: 25,
        }),
      );

      const businessRepo = new BusinessRepository(db);
      businessRepo.ingestCandidatesBatch(
        [
          {
            sourceCode: 'osm_overpass',
            sourceRef: 'node/5001',
            recordLicence: 'ODbL-1.0',
            displayName: 'Smile Craft Dental',
            categoryCode: 'dental',
            lat: 12.97,
            lon: 77.59,
            address: { street: 'Indiranagar 100ft Rd', postcode: '560038' },
            city: 'Bengaluru',
            state: 'Karnataka',
            countryCode: 'IN',
            phoneRaw: '+91 80 4123 4567',
            websiteRaw: 'https://smilecraft.in',
            emailRaw: 'appointments@smilecraft.in',
            notes: null,
            rawPayload: { tags: { name: 'Smile Craft Dental' } },
          },
        ],
        { campaignId, denylistDomains: DENYLIST },
      );

      const bizList = businessRepo.listBusinesses({ campaignId, limit: 10 });
      expect(bizList).toHaveLength(1);
      const business = bizList[0]!;

      const evidenceRepo = new EvidenceRepository(db);
      const ev = evidenceRepo.append({
        businessId: business.id,
        kind: 'http_check',
        url: 'https://smilecraft.in',
        value: { status: 200, bookingLinkFound: false },
        collectorVersion: COLLECTOR_VERSION,
      });

      const contactRepo = new ContactPointRepository(db);
      contactRepo.upsertContact({
        businessId: business.id,
        type: 'email',
        value: 'appointments@smilecraft.in',
        valueNorm: 'appointments@smilecraft.in',
        sourceEvidenceId: ev.id,
        verificationLevel: 'published_on_official_site',
      });

      const factRepo = new FactRepository(db);
      factRepo.recordFact({
        businessId: business.id,
        key: 'website_classification',
        value: 'WEBSITE_POSSIBLY_OUTDATED',
        evidenceIds: [ev.id],
        confirmedBy: 'human',
        sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
        status: 'verified',
      });
      factRepo.recordFact({
        businessId: business.id,
        key: 'booking_link',
        value: 'missing',
        evidenceIds: [ev.id],
        confirmedBy: 'rule',
        sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
        status: 'observed',
      });

      const secretRepo = new SecretRepository(db);
      const secretVault = new MainSecretVault(secretRepo);
      secretVault.setGeminiApiKey('AIzaMockKeyStoredViaSecretRepo');
      secretVault.setGmailTokens({
        accessToken: 'ya29.valid_send_token',
        refreshToken: '1//refresh',
        expiresAtMs: Date.now() + 3_600_000,
        scope: GMAIL_SEND_SCOPE,
        tokenType: 'Bearer',
      });
      settingRepo.updateGmailMeta({
        connected: true,
        clientId: '12345-client.apps.googleusercontent.com',
        senderEmail: profile.email,
        scope: GMAIL_SEND_SCOPE,
        needsReauth: false,
        lastError: null,
      });

      // Deterministic template fallback when provider mode is set to template_only
      settingRepo.updateAiSettingsMeta({
        provider: 'template_only',
        model: 'gemini-2.5-flash-lite',
      });

      const draftRunner = new MainDraftRunner(db, secretVault);
      const batch = await draftRunner.generateForCampaignBatch({ campaignId, limit: 10 });
      expect(batch.drafts).toHaveLength(1);
      expect(batch.fallbackCount).toBe(1);

      const draftRepo = new DraftRepository(db);
      const item = batch.drafts[0]!;
      expect(item.draft.status).toBe('AWAITING_APPROVAL');
      expect(item.claims.length).toBeGreaterThanOrEqual(1);
      expect(item.lint.passed).toBe(true);

      // Secret isolation check: API keys/tokens must never leak into draft or ai_conclusion
      const conclusionRow = db
        .prepare<[string], { output_json: string }>('SELECT output_json FROM ai_conclusion WHERE id = ?')
        .get(item.draft.aiConclusionId!);
      expect(conclusionRow?.output_json).not.toContain('AIzaMockKey');

      // Approval MUST fail before human confirms claims
      expect(() => draftRepo.approveDraft(item.draft.id, profile)).toThrow();

      // Human confirms all claims -> approve succeeds
      for (const claim of item.claims) {
        draftRepo.setClaimDecision({ claimId: claim.id, action: 'approve' });
      }
      const approved = draftRepo.approveDraft(item.draft.id, profile);
      expect(approved.status).toBe('APPROVED');

      // Request confirmation ticket bound to current hash
      let gmailSendCalls = 0;
      const gmailSender = new MainGmailSender(db, secretVault, async (_url, init) => {
        gmailSendCalls += 1;
        const parsed = JSON.parse(String(init?.body)) as { raw: string };
        const rawMime = Buffer.from(parsed.raw, 'base64url').toString('utf8');
        expect(rawMime).toContain('To: "Smile Craft Dental" <appointments@smilecraft.in>');
        expect(rawMime).toContain('List-Unsubscribe: <mailto:dhivith@brightlocal.in?subject=unsubscribe>');
        expect(rawMime).toContain('Reply STOP to opt out');
        return new Response(
          JSON.stringify({ id: 'gmail_sent_101', threadId: 'thr_101' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });

      const staleTicket = gmailSender.requestSendConfirmation(item.draft.id);

      // Editing draft content after approval MUST clear approval and reject stale confirm ticket
      const afterEdit = draftRepo.updateDraftContent({
        draftId: item.draft.id,
        subject: 'Quick clinic booking check',
        body: approved.body.replace('no pressure', 'zero obligation'),
      });
      expect(afterEdit.status).toBe('DRAFT');
      expect(afterEdit.approvedAt).toBeNull();

      await expect(
        gmailSender.confirmAndSend({
          draftId: item.draft.id,
          confirmToken: staleTicket.confirmToken,
        }),
      ).rejects.toThrow();

      // Re-approve & issue fresh confirmation ticket -> confirmAndSend delivers once cleanly
      draftRepo.approveDraft(item.draft.id, profile);
      const freshTicket = gmailSender.requestSendConfirmation(item.draft.id);
      const sendResult = await gmailSender.confirmAndSend({
        draftId: freshTicket.draftId,
        confirmToken: freshTicket.confirmToken,
      });

      expect(sendResult.message.gmailMessageId).toBe('gmail_sent_101');
      expect(gmailSendCalls).toBe(1);

      const finalDraft = draftRepo.getDraftById(item.draft.id)!;
      expect(finalDraft.status).toBe('SENT');

      // Duplicate send protection: lock and send MUST both fail
      const outreachRepo = new OutreachRepository(db);
      expect(outreachRepo.acquireSendLock(item.draft.id, 'dup_key').acquired).toBe(false);

      // Suppression enforcement on a second draft
      const suppressionRepo = new SuppressionRepository(db);
      suppressionRepo.addSuppression({
        entityType: 'domain',
        value: 'smilecraft.in',
        reason: 'opt_out',
        sourceRef: 'STOP reply',
      });
      const secondDraftGen = await draftRunner.generateForBusiness({ businessId: business.id });
      const secondItem = secondDraftGen.drafts[0]!;
      expect(secondItem.suppressedReason).toBe('opt_out');
      expect(() => gmailSender.requestSendConfirmation(secondItem.draft.id)).toThrow();
    } finally {
      db.close();
    }
  });
});
