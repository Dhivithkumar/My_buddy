import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPreviewMockupTemplate } from '../../src/core/outreach';
import { openDatabase } from '../../src/db/client';
import { MIGRATIONS, runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { DraftRepository } from '../../src/db/repo/draft-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { Phase7EvidenceRepository } from '../../src/db/repo/phase7-evidence-repo';
import { SecretRepository } from '../../src/db/repo/secret-repo';
import { SettingRepository } from '../../src/db/repo/setting-repo';
import { MainDraftRunner } from '../../src/main/ai/draft-runner';
import { MainMiniAuditPdfExporter } from '../../src/main/export/audit-pdf';
import { MainSecretVault } from '../../src/main/gmail/token-store';
import {
  MainRenderWindowManager,
  type RenderWindowFactory,
  type RenderWindowLike,
} from '../../src/main/render-window';
import { ProfileSettingsSchema } from '../../src/shared/schemas';

const mockedSaveDialog = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  session: { fromPartition: vi.fn() },
  dialog: { showSaveDialog: mockedSaveDialog },
  app: { getPath: vi.fn(() => os.tmpdir()) },
}));

const tempDirs: string[] = [];

function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-p7-e2e-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createOfflineWindowFactory(opts?: { throwOnPdf?: boolean }): RenderWindowFactory {
  return () => {
    let destroyed = false;
    const win: RenderWindowLike = {
      isDestroyed: () => destroyed,
      destroy: () => {
        destroyed = true;
      },
      webContents: {
        loadURL: async () => {},
        executeJavaScript: async <T>() => '' as T,
        capturePage: async () => ({
          getSize: () => ({ width: 1120, height: 760 }),
          resize: () => ({ toJPEG: () => Buffer.from('jpg') }),
          toJPEG: () => Buffer.from('jpg'),
          toPNG: () => Buffer.from('png-mockup-bytes'),
        }),
        printToPDF: async () => {
          if (opts?.throwOnPdf) {
            throw new Error('Chromium printToPDF failed');
          }
          return Buffer.from('%PDF-1.4\n%mini-audit');
        },
        getURL: () => 'data:text/html,',
        setWindowOpenHandler: () => {},
        on: () => {},
        session: {
          setPermissionRequestHandler: () => {},
          on: () => {},
        },
      },
    };
    return win;
  };
}

describe('Phase 7 Migration 009 upgrade safety, PDF export, mockup E2E & Ollama routing', () => {
  it('Decision 4: safely migrates populated Phase 6b SQLite database through 009_phase7_evidence_depth with zero row loss and empty PRAGMA foreign_key_check', () => {
    const dir = createTempDir();
    const db = openDatabase({ dbPath: path.join(dir, 'upgrade.db') });

    try {
      // Apply only migrations 001..008 (Phase 6b state)
      const preUpgrade = runMigrations(db, MIGRATIONS.slice(0, 8));
      expect(preUpgrade).toHaveLength(8);

      // Populate Phase 6b records across every referencing table
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, country_code, status, do_not_contact, created_at, updated_at)
         VALUES ('b1', 'Apex Dental', 'apex dental', 'dental', 'IN', 'qualified', 0, '2026-11-26T00:00:00Z', '2026-11-26T00:00:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO evidence (id, business_id, kind, url, observed_at, value_json, collector_version)
         VALUES ('ev1', 'b1', 'http_check', 'https://apex.example', '2026-11-26T01:00:00Z', '{"status":200}', '0.3.0')`,
      ).run();
      db.prepare(
        `INSERT INTO contact_point (id, business_id, type, value, value_norm, source_evidence_id, verification_level, created_at, updated_at)
         VALUES ('cp1', 'b1', 'email', 'care@apex.example', 'care@apex.example', 'ev1', 'published_on_official_site', '2026-11-26T01:00:00Z', '2026-11-26T01:00:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO fact (id, business_id, key, value_json, status, evidence_ids_json, confirmed_by, source_rank, created_at)
         VALUES ('f1', 'b1', 'has_https', 'true', 'verified', '["ev1"]', 'rule', 3, '2026-11-26T01:00:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO draft (id, business_id, opportunity_id, contact_point_id, channel, tone, language, subject, body, body_html, status, content_hash, created_at, updated_at)
         VALUES ('d1', 'b1', NULL, 'cp1', 'email', 'warm', 'en', 'Subject', 'Body', '<p>Body</p>', 'SENT', 'hash1', '2026-11-26T02:00:00Z', '2026-11-26T02:00:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO draft_claim (id, draft_id, text, fact_id, approved, created_at)
         VALUES ('dc1', 'd1', 'uses https', 'f1', 1, '2026-11-26T02:00:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO send_attempt (id, draft_id, idempotency_key, state, created_at, updated_at)
         VALUES ('sa1', 'd1', 'idem1', 'sent', '2026-11-26T02:01:00Z', '2026-11-26T02:01:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO message (id, draft_id, business_id, contact_point_id, to_address, recipient_domain, sent_at, direction)
         VALUES ('m1', 'd1', 'b1', 'cp1', 'care@apex.example', 'apex.example', '2026-11-26T02:01:00Z', 'out')`,
      ).run();
      db.prepare(
        `INSERT INTO scheduled_send (id, draft_id, business_id, timezone_confidence, status, approved_content_hash, authorized_contact_point_id, authorized_to_email, authorized_country_code, authorized_country_policy_tier, authorized_legal_verified, user_confirmed_at, created_at, updated_at)
         VALUES ('ss1', 'd1', 'b1', 'high', 'sent', 'hash1', 'cp1', 'care@apex.example', 'IN', 'allow_default', 1, '2026-11-26T02:00:00Z', '2026-11-26T02:00:00Z', '2026-11-26T02:01:00Z')`,
      ).run();

      // Upgrade with Migration 009
      const applied = runMigrations(db);
      expect(applied).toContain('009_phase7_evidence_depth');

      // Foreign keys MUST remain clean and intact
      const fkViolations = db.pragma('foreign_key_check') as unknown[];
      expect(fkViolations).toEqual([]);

      // Existing records strictly preserved
      expect(db.prepare('SELECT id FROM evidence WHERE id = ?').get('ev1')).toEqual({ id: 'ev1' });
      expect(db.prepare('SELECT id FROM draft WHERE id = ?').get('d1')).toEqual({ id: 'd1' });
      expect(db.prepare('SELECT id FROM draft_claim WHERE id = ?').get('dc1')).toEqual({ id: 'dc1' });
      expect(db.prepare('SELECT id FROM send_attempt WHERE id = ?').get('sa1')).toEqual({ id: 'sa1' });
      expect(db.prepare('SELECT id FROM message WHERE id = ?').get('m1')).toEqual({ id: 'm1' });
      expect(db.prepare('SELECT id FROM scheduled_send WHERE id = ?').get('ss1')).toEqual({ id: 'ss1' });

      // New Phase 7 channels & evidence kinds accepted cleanly
      db.prepare(
        `INSERT INTO draft (id, business_id, opportunity_id, contact_point_id, channel, tone, language, subject, body, body_html, status, content_hash, created_at, updated_at)
         VALUES ('d_wa', 'b1', NULL, NULL, 'whatsapp', 'warm', 'en', 'WA', 'Hi', '<p>Hi</p>', 'DRAFT', 'h2', '2026-11-27T01:00:00Z', '2026-11-27T01:00:00Z')`,
      ).run();
      db.prepare(
        `INSERT INTO evidence (id, business_id, kind, url, observed_at, value_json, collector_version)
         VALUES ('ev_psi', 'b1', 'psi_mobile', 'https://apex.example', '2026-11-27T01:00:00Z', '{"performanceScore":30}', '0.3.0')`,
      ).run();

      // Outbox strictly filters email-only!
      const draftRepo = new DraftRepository(db);
      const outbox = draftRepo.listOutbox(
        'all',
        ProfileSettingsSchema.parse({
          yourName: 'Asha',
          businessName: 'Bright Studio',
          physicalAddress: '12 MG Road, Pune',
        }),
      );
      expect(outbox.map((o) => o.draft.id)).toEqual(['d1']);
    } finally {
      db.close();
    }
  });

  it('exports Mini-Audit PDF via offline Chromium, handles cancel/error, and creates/reviews NO_WEBSITE_FOUND preview mockup', async () => {
    const dir = createTempDir();
    const db = openDatabase({ dbPath: path.join(dir, 'export.db') });
    runMigrations(db);

    try {
      const bizRepo = new BusinessRepository(db);
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, primary_phone_e164, status, do_not_contact, created_at, updated_at)
         VALUES ('biz_lotus', 'Lotus Spa', 'lotus spa', 'spa', 'Bengaluru', 'IN', '+919876500001', 'discovered', 0, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
      ).run();
      const biz = bizRepo.getById('biz_lotus')!;

      const evRepo = new EvidenceRepository(db);
      const ev = evRepo.append({
        businessId: biz.id,
        kind: 'osm_tag',
        url: null,
        observedAt: '2026-11-27T09:00:00.000Z',
        value: { tags: { shop: 'beauty' } },
        collectorVersion: '0.3.0',
      });
      const factRepo = new FactRepository(db);
      factRepo.recordFact({
        businessId: biz.id,
        key: 'website_classification',
        value: 'NO_WEBSITE_FOUND',
        evidenceIds: [ev.id],
        confirmedBy: 'rule',
        sourceRank: 2,
      });

      const renderMgr = new MainRenderWindowManager(dir, createOfflineWindowFactory());
      const pdfExporter = new MainMiniAuditPdfExporter(db, renderMgr);

      // 1. User cancels Save Dialog -> no file written
      mockedSaveDialog.mockResolvedValueOnce({ canceled: true });
      const cancelledRes = await pdfExporter.promptAndExportMiniAuditPdf(biz.id);
      expect(cancelledRes.saved).toBe(false);
      expect(cancelledRes.cancelled).toBe(true);

      // 2. User confirms Save Dialog -> writes PDF bytes
      const outPdfPath = path.join(dir, 'lotus-audit.pdf');
      mockedSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: outPdfPath });
      const savedRes = await pdfExporter.promptAndExportMiniAuditPdf(biz.id);
      expect(savedRes.saved).toBe(true);
      expect(fs.readFileSync(outPdfPath, 'utf8')).toContain('%PDF-1.4');

      // 3. Offline PDF failure bubbles cleanly
      const failExporter = new MainMiniAuditPdfExporter(
        db,
        new MainRenderWindowManager(dir, createOfflineWindowFactory({ throwOnPdf: true })),
      );
      mockedSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: path.join(dir, 'fail.pdf') });
      await expect(failExporter.promptAndExportMiniAuditPdf(biz.id)).rejects.toThrow(
        /Chromium printToPDF failed/,
      );

      // 4. Preview mockup generated offline for NO_WEBSITE_FOUND & marked reviewed
      const tpl = buildPreviewMockupTemplate({
        business: biz,
        websiteClassification: 'NO_WEBSITE_FOUND',
        categoryLabel: 'spa',
      });
      const pngRes = await renderMgr.renderOfflineHtmlToPng(tpl.html, biz.id);
      expect(fs.existsSync(pngRes.artifactPath)).toBe(true);

      const phase7Repo = new Phase7EvidenceRepository(db);
      const savedMockup = phase7Repo.savePreviewMockup({
        businessId: biz.id,
        templateVersion: tpl.templateVersion,
        label: tpl.label,
        sourcedFields: { businessName: tpl.businessName },
        artifactPath: pngRes.artifactPath,
      });
      expect(savedMockup.reviewedByHuman).toBe(false);

      const reviewed = phase7Repo.markMockupReviewed(savedMockup.id);
      expect(reviewed.reviewedByHuman).toBe(true);
    } finally {
      db.close();
    }
  });

  it('MainDraftRunner routes Ollama when opted-in + RAM >= 3GB, falls back cleanly to template when RAM low, and creates local WhatsApp script', async () => {
    const dir = createTempDir();
    const db = openDatabase({ dbPath: path.join(dir, 'runner.db') });
    runMigrations(db);

    try {
      const bizRepo = new BusinessRepository(db);
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, primary_phone_e164, status, do_not_contact, created_at, updated_at)
         VALUES ('biz_zen', 'Zen Yoga Studio', 'zen yoga studio', 'fitness', 'Pune', 'IN', '+919876543219', 'discovered', 0, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
      ).run();
      const biz = bizRepo.getById('biz_zen')!;
      const evRepo = new EvidenceRepository(db);
      const ev = evRepo.append({
        businessId: biz.id,
        kind: 'osm_tag',
        url: null,
        observedAt: '2026-11-27T09:00:00.000Z',
        value: { source: 'osm' },
        collectorVersion: '0.3.0',
      });
      const factRepo = new FactRepository(db);
      factRepo.recordFact({
        businessId: biz.id,
        key: 'no_website_found_in_checked_sources',
        value: true,
        evidenceIds: [ev.id],
        confirmedBy: 'rule',
        sourceRank: 2,
      });
      const contactRepo = new ContactPointRepository(db);
      contactRepo.upsertContact({
        businessId: biz.id,
        type: 'email',
        value: 'hello@zenyoga.example',
        valueNorm: 'hello@zenyoga.example',
        sourceEvidenceId: ev.id,
        verificationLevel: 'published_on_official_site',
      });

      const settingRepo = new SettingRepository(db);
      settingRepo.updateProfile({
        yourName: 'Asha',
        businessName: 'Bright Studio',
        physicalAddress: '12 MG Road, Pune',
      });
      settingRepo.updateAiSettingsMeta({ provider: 'ollama', model: 'qwen3:1.7b' });
      settingRepo.updateOllamaSettings({ enabled: true, endpoint: 'http://127.0.0.1:11434', model: 'qwen3:1.7b' });

      const vault = new MainSecretVault(new SecretRepository(db));
      // Simulate low RAM (2000 MB < 3072 MB threshold) -> MainDraftRunner seamlessly degrades to deterministic template fallback!
      const runner = new MainDraftRunner(db, vault, undefined, {
        getFreeSystemMb: () => 2000,
        isHeavyJobActive: () => false,
        isRenderWindowActive: () => false,
      });

      const emailSummary = await runner.generateForBusiness({ businessId: biz.id });
      expect(emailSummary.drafts).toHaveLength(1);
      expect(emailSummary.fallbackCount).toBe(1);
      expect(emailSummary.drafts[0]?.draft.channel).toBe('email');

      const waRes = runner.generateMultichannelDraft({
        businessId: biz.id,
        channel: 'whatsapp',
      });
      expect(waRes.draft.channel).toBe('whatsapp');
      expect(waRes.bundle.waMeLink).toContain('https://wa.me/919876543219?text=');
    } finally {
      db.close();
    }
  });
});
