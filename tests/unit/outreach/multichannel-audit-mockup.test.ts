import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildMiniAuditModel,
  buildMultichannelDraftBundle,
  buildPreviewMockupTemplate,
  buildSafeWaMeLink,
  MOCKUP_CONCEPT_LABEL,
  renderMiniAuditHtml,
} from '../../../src/core/outreach';
import { openDatabase } from '../../../src/db/client';
import { runMigrations } from '../../../src/db/migrate';
import { BusinessRepository } from '../../../src/db/repo/business-repo';
import { DraftRepository } from '../../../src/db/repo/draft-repo';
import { SecretRepository } from '../../../src/db/repo/secret-repo';
import { SettingRepository } from '../../../src/db/repo/setting-repo';
import { MainGmailSender } from '../../../src/main/gmail/send';
import { MainSecretVault } from '../../../src/main/gmail/token-store';
import { ProfileSettingsSchema } from '../../../src/shared/schemas';
import type { BusinessRecord, FactRecord } from '../../../src/shared/types';

const tempDirs: string[] = [];

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-mc-test-'));
  tempDirs.push(dir);
  const db = openDatabase({ dbPath: path.join(dir, 'test.db') });
  runMigrations(db);
  return db;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

const baseBusiness: BusinessRecord = {
  id: 'biz_1',
  displayName: 'Sunrise Care',
  nameNorm: 'sunrise care',
  categoryCode: 'clinic',
  lat: 18.52,
  lon: 73.85,
  geohash7: 'te7ud2e',
  addressJson: '{}',
  city: 'Pune',
  state: 'MH',
  countryCode: 'IN',
  primaryPhoneE164: '+919876543210',
  primaryPhoneRaw: '9876543210',
  registrableDomain: 'sunrisecare.example',
  websiteRaw: 'https://sunrisecare.example',
  emailRaw: 'hello@sunrisecare.example',
  notes: null,
  status: 'researched',
  doNotContact: false,
  mergedIntoId: null,
  createdAt: '2026-11-27T08:00:00.000Z',
  updatedAt: '2026-11-27T08:00:00.000Z',
};

const baseFact: FactRecord = {
  id: 'fact_1',
  businessId: 'biz_1',
  key: 'has_viewport_meta',
  valueJson: 'false',
  status: 'verified',
  evidenceIdsJson: '["ev_1"]',
  confirmedBy: 'rule',
  sourceRank: 3,
  supersededById: null,
  hasConflict: false,
  createdAt: '2026-11-27T08:05:00.000Z',
};

describe('Multichannel drafts, Mini-Audit PDF model & Mockup previews', () => {
  it('generates fact-grounded WhatsApp & Call drafts and blocks empty-fact generation', () => {
    const wa = buildMultichannelDraftBundle({
      channel: 'whatsapp',
      business: baseBusiness,
      facts: [baseFact],
      opportunity: null,
      senderName: 'Asha',
      senderBusinessName: 'Bright Studio',
      verifiedPhone: '+919876543210',
    });

    expect(wa.channel).toBe('whatsapp');
    expect(wa.claims).toEqual([expect.objectContaining({ factId: 'fact_1' })]);
    expect(wa.waMeLink).toContain('https://wa.me/919876543210?text=');
    expect(wa.body).toContain('has viewport meta');

    const call = buildMultichannelDraftBundle({
      channel: 'call',
      business: baseBusiness,
      facts: [baseFact],
      opportunity: null,
      senderName: 'Asha',
      senderBusinessName: 'Bright Studio',
      verifiedPhone: '+919876543210',
    });
    expect(call.waMeLink).toBeNull();
    expect(call.claims[0]?.factId).toBe('fact_1');

    expect(() =>
      buildMultichannelDraftBundle({
        channel: 'whatsapp',
        business: baseBusiness,
        facts: [],
        opportunity: null,
        senderName: 'Asha',
        senderBusinessName: 'Bright Studio',
        verifiedPhone: '+919876543210',
      }),
    ).toThrow(/At least one stored fact/i);

    expect(buildSafeWaMeLink(null, 'hi')).toBeNull();
    expect(buildSafeWaMeLink('123', 'hi')).toBeNull();
  });

  it('Decision 4: keeps WhatsApp & Call drafts completely blocked from Gmail Outbox, approval & sending', async () => {
    const db = createTempDb();
    try {
      const bizRepo = new BusinessRepository(db);
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, primary_phone_e164, status, do_not_contact, created_at, updated_at)
         VALUES ('biz_local', 'Local Shop', 'local shop', 'retail', 'Pune', 'IN', '+919876543210', 'discovered', 0, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
      ).run();
      const biz = bizRepo.getById('biz_local')!;
      db.prepare(
        `INSERT INTO evidence (id, business_id, kind, url, observed_at, value_json, collector_version)
         VALUES ('ev_local', 'biz_local', 'http_check', 'https://local.example', '2026-11-27T00:00:00Z', '{}', '0.3.0')`,
      ).run();
      db.prepare(
        `INSERT INTO fact (id, business_id, key, value_json, status, evidence_ids_json, confirmed_by, source_rank, created_at)
         VALUES ('f_local', 'biz_local', 'has_https', 'false', 'verified', '["ev_local"]', 'rule', 3, '2026-11-27T00:00:00Z')`,
      ).run();
      const draftRepo = new DraftRepository(db);
      const profile = ProfileSettingsSchema.parse({
        yourName: 'Asha',
        businessName: 'Bright Studio',
        physicalAddress: '12 MG Road, Pune',
      });
      new SettingRepository(db).updateProfile(profile);

      const waDraft = draftRepo.saveMultichannelDraft({
        businessId: biz.id,
        opportunityId: null,
        contactPointId: null,
        channel: 'whatsapp',
        tone: 'warm',
        language: 'en',
        subject: 'WhatsApp note — Local Shop',
        body: 'Hi Local Shop team, noticed your listing.',
        claims: [{ claimText: 'has_https: false', factId: 'f_local' }],
      });

      const callDraft = draftRepo.saveMultichannelDraft({
        businessId: biz.id,
        opportunityId: null,
        contactPointId: null,
        channel: 'call',
        tone: 'direct',
        language: 'en',
        subject: 'Call script — Local Shop',
        body: 'Opener for Local Shop.',
        claims: [{ claimText: 'has_https: false', factId: 'f_local' }],
      });

      // Reject unsupported/missing fact IDs strictly before saving WhatsApp or call drafts
      expect(() =>
        draftRepo.saveMultichannelDraft({
          businessId: biz.id,
          opportunityId: null,
          contactPointId: null,
          channel: 'whatsapp',
          tone: 'warm',
          language: 'en',
          subject: 'Unsupported claim check',
          body: 'Fabricated claim text.',
          claims: [{ claimText: 'fabricated metric', factId: 'fact_nonexistent' }],
        }),
      ).toThrow(/missing or rejected fact/i);

      // Strictly excluded from email Outbox
      expect(draftRepo.listOutbox('all', profile)).toHaveLength(0);
      expect(() => draftRepo.approveDraft(waDraft.id, profile)).toThrow(/email drafts/i);

      const gmailSender = new MainGmailSender(
        db,
        new MainSecretVault(new SecretRepository(db)),
      );
      expect(() => gmailSender.requestSendConfirmation(waDraft.id)).toThrow(
        /strictly restricted to email/i,
      );
      expect(() => gmailSender.requestSendConfirmation(callDraft.id)).toThrow(
        /strictly restricted to email/i,
      );
      await expect(
        gmailSender.confirmAndSend({ draftId: waDraft.id, confirmToken: 'fake-token-1234567890' }),
      ).rejects.toThrow(/strictly restricted to email/i);
      expect(() =>
        gmailSender.authorizeAndQueueScheduledSend({
          draftId: callDraft.id,
          confirmToken: 'fake-token-1234567890',
        }),
      ).toThrow(/strictly restricted to email/i);
    } finally {
      db.close();
    }
  });

  it('renders strict observational Mini-Audit HTML omitting internal scores and speculative guesses', () => {
    const model = buildMiniAuditModel({
      business: baseBusiness,
      website: null,
      psi: {
        domain: 'sunrisecare.example',
        requestedUrl: 'https://googleapis.example',
        strategy: 'mobile',
        status: 'success',
        performanceScore: 32,
        metrics: { fcpMs: 2400, lcpMs: null },
        evidenceId: 'ev_psi',
        fetchedAt: '2026-11-27T09:00:00.000Z',
        expiresAt: '2026-12-27T09:00:00.000Z',
        cached: false,
      },
      detectors: null,
      detectorEvidenceId: null,
      evidence: [],
      facts: [baseFact],
      assessmentDateIso: '2026-11-27T10:00:00.000Z',
    });

    const html = renderMiniAuditHtml(model);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('32/100');
    expect(html).toContain('Unavailable'); // Missing LCP/CLS remain explicitly unavailable
    expect(html).toContain('ev_psi');
    expect(html).not.toContain('displayed_total');
    expect(html).not.toContain('AIza');
  });

  it('builds strictly labelled concept preview ONLY for NO_WEBSITE_FOUND businesses', () => {
    expect(() =>
      buildPreviewMockupTemplate({
        business: baseBusiness,
        websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
        categoryLabel: 'Clinic',
      }),
    ).toThrow(/NO_WEBSITE_FOUND/);

    const tpl = buildPreviewMockupTemplate({
      business: baseBusiness,
      websiteClassification: 'NO_WEBSITE_FOUND',
      categoryLabel: 'Dental Clinic',
    });
    expect(tpl.label).toBe(MOCKUP_CONCEPT_LABEL);
    expect(tpl.html).toContain(MOCKUP_CONCEPT_LABEL);
    expect(tpl.html).toContain('Sunrise Care');
    expect(tpl.html).toContain('Pune, MH, IN');
    expect(tpl.html).toContain("default-src 'none'");
  });
});
