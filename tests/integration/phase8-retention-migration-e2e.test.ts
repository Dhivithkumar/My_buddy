import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RETENTION_REDACTED_NAME } from '../../src/core/hardening';
import { openDatabase } from '../../src/db/client';
import { MIGRATIONS, runMigrations } from '../../src/db/migrate';
import { MainRetentionService } from '../../src/main/hardening/retention-service';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-p8-ret-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    if (fs.existsSync(d)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }
});

describe('Phase 8 Integration: Migration 010 & 12-Month Retention / Single-Prospect Scrubbing', () => {
  it('migrates populated 009 DB safely to 010 and enforces strict 12-month retention & GDPR deletion while preserving suppression + audit logs', () => {
    const workDir = makeTempDir();
    const dbPath = path.join(workDir, 'retention.db');
    const artifactsDir = path.join(workDir, 'artifacts');
    fs.mkdirSync(artifactsDir, { recursive: true });

    const db = openDatabase({ dbPath });
    try {
      // Migrate up to 009 first, populate data, then migrate to 010
      runMigrations(db, MIGRATIONS.slice(0, 9));

      const oldIso = '2025-10-01T10:00:00.000Z';
      const recentIso = '2026-10-15T10:00:00.000Z';
      const nowIso = '2026-11-27T12:00:00.000Z';

      const insertBiz = db.prepare(
        `INSERT INTO business (
           id, display_name, name_norm, address_json, primary_phone_raw, website_raw, category_code, country_code, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'dental_clinic', 'US', ?, ?, ?)`,
      );

      // Eligible: Lost > 12m (with sent message + artifact)
      insertBiz.run('biz-lost-old', 'Lost Old Dental', 'lost old dental', '{"line1":"1 Old Rd"}', '+15550001', 'https://lostold.example', 'Lost', oldIso, oldIso);
      // Eligible: Never qualified Discovered > 12m
      insertBiz.run('biz-disc-old', 'Discovered Never Qual', 'discovered never qual', '{"line1":"2 Old Rd"}', '+15550002', 'https://discold.example', 'Discovered', oldIso, oldIso);
      // Excluded: Discovered > 12m, but had Qualified history
      insertBiz.run('biz-disc-reverted', 'Reverted Discovered', 'reverted discovered', '{"line1":"3 Old Rd"}', '+15550003', 'https://rev.example', 'Discovered', oldIso, oldIso);
      // Excluded: Active pipeline stage > 12m
      insertBiz.run('biz-qualified-old', 'Active Qualified Co', 'active qualified co', '{"line1":"4 Active"}', '+15550004', 'https://qual.example', 'Qualified', oldIso, oldIso);
      insertBiz.run('biz-won-old', 'Active Won Co', 'active won co', '{"line1":"5 Won"}', '+15550005', 'https://won.example', 'Won', oldIso, oldIso);
      // Excluded: Recent Lost < 12m
      insertBiz.run('biz-lost-recent', 'Recent Lost Co', 'recent lost co', '{"line1":"6 New"}', '+15550006', 'https://recent.example', 'Lost', recentIso, recentIso);

      // History establishing Qualified earlier for biz-disc-reverted & Lost timestamp for biz-lost-old
      db.prepare(
        `INSERT INTO crm_stage_history (id, business_id, from_stage, to_stage, source, reason, created_at)
         VALUES (?, ?, ?, ?, 'user_manual', ?, ?)`,
      ).run('hist-1', 'biz-lost-old', 'Sent', 'Lost', 'No budget', oldIso);
      db.prepare(
        `INSERT INTO crm_stage_history (id, business_id, from_stage, to_stage, source, reason, created_at)
         VALUES (?, ?, ?, ?, 'user_manual', ?, ?)`,
      ).run('hist-2', 'biz-disc-reverted', 'Discovered', 'Qualified', 'Looked good', oldIso);

      // Contacts + draft + message for biz-lost-old (to verify FK preservation!) + contact for biz-disc-old
      db.prepare(
        `INSERT INTO contact_point (id, business_id, type, value, value_norm, verification_level, created_at, updated_at)
         VALUES (?, ?, 'email', ?, ?, 'published_on_official_site', ?, ?)`,
      ).run('cp-lost-old', 'biz-lost-old', 'old@lost.example', 'old@lost.example', oldIso, oldIso);
      db.prepare(
        `INSERT INTO contact_point (id, business_id, type, value, value_norm, verification_level, created_at, updated_at)
         VALUES (?, ?, 'email', ?, ?, 'published_on_official_site', ?, ?)`,
      ).run('cp-disc-old', 'biz-disc-old', 'old@disc.example', 'old@disc.example', oldIso, oldIso);

      db.prepare(
        `INSERT INTO draft (
           id, business_id, contact_point_id, channel, tone, language, subject, body, body_html, status, content_hash, created_at, updated_at
         ) VALUES (?, ?, ?, 'email', 'consultative', 'en', 'Hello', 'Body text', '<p>Body text</p>', 'SENT', 'hash-lost-old', ?, ?)`,
      ).run('draft-lost-old', 'biz-lost-old', 'cp-lost-old', oldIso, oldIso);

      db.prepare(
        `INSERT INTO message (
           id, draft_id, business_id, contact_point_id, to_address, recipient_domain, sent_at, direction
         ) VALUES (?, ?, ?, ?, 'old@lost.example', 'lost.example', ?, 'out')`,
      ).run('msg-lost-old', 'draft-lost-old', 'biz-lost-old', 'cp-lost-old', oldIso);

      // Suppression record must remain untouched!
      db.prepare(
        `INSERT INTO suppression (id, value_norm, entity_type, reason, created_at)
         VALUES ('sup-1', 'old@lost.example', 'email', 'opt_out', ?)`,
      ).run(oldIso);

      // Evidence artifact on disk inside artifactsDir for biz-lost-old
      const oldShotPath = path.join(artifactsDir, 'lost-old-desktop.png');
      fs.writeFileSync(oldShotPath, Buffer.from('fake-png-bytes'));
      db.prepare(
        `INSERT INTO evidence (
           id, business_id, kind, url, observed_at, value_json, artifact_path, collector_version
         ) VALUES ('ev-1', 'biz-lost-old', 'http_check', 'https://lostold.example', ?, '{}', ?, 'c1')`,
      ).run(oldIso, oldShotPath);

      // Upgrade schema to 010
      const applied = runMigrations(db);
      expect(applied).toContain('010_phase8_learning_hardening');
      expect(db.pragma('foreign_key_check')).toEqual([]);

      const retention = new MainRetentionService(
        () => db,
        () => artifactsDir,
      );

      // Preview strictly includes biz-lost-old and biz-disc-old
      const preview = retention.previewTwelveMonthEligible(nowIso);
      expect(preview.totalBusinesses).toBe(2);
      expect(preview.candidates.map((c) => c.businessId).sort()).toEqual([
        'biz-disc-old',
        'biz-lost-old',
      ]);

      // Execute sweep
      const sweepRes = retention.executeRetentionSweep({
        reason: 'Annual 12-month cleanup',
        nowIso,
      });
      expect(sweepRes.scrubbedBusinesses).toBe(2);
      expect(sweepRes.artifactsRemoved).toBe(1);
      expect(fs.existsSync(oldShotPath)).toBe(false);
      expect(db.pragma('foreign_key_check')).toEqual([]);

      // Scrubbed business keeps structural row with redacted display_name & timestamp
      const lostRow = db
        .prepare<[], { display_name: string; pii_scrubbed_at: string | null }>(
          `SELECT display_name, pii_scrubbed_at FROM business WHERE id = 'biz-lost-old'`,
        )
        .get()!;
      expect(lostRow.display_name).toBe(RETENTION_REDACTED_NAME);
      expect(lostRow.pii_scrubbed_at).toBe(nowIso);

      // Message-linked contact was scrubbed + suppressed, unreferenced cp-disc-old deleted
      const cpLostRow = db
        .prepare<[], { value_norm: string; suppressed: number }>(
          `SELECT value_norm, suppressed FROM contact_point WHERE id = 'cp-lost-old'`,
        )
        .get()!;
      expect(cpLostRow.value_norm).toBe('redacted:cp-lost-old');
      expect(cpLostRow.suppressed).toBe(1);
      expect(
        db.prepare(`SELECT id FROM contact_point WHERE id = 'cp-disc-old'`).get(),
      ).toBeUndefined();

      // Suppression and CRM stage history preserved
      expect(db.prepare(`SELECT id FROM suppression WHERE id = 'sup-1'`).get()).toBeDefined();
      expect(
        db.prepare(`SELECT id FROM crm_stage_history WHERE business_id = 'biz-lost-old'`).get(),
      ).toBeDefined();

      // Protected active prospects untouched
      const qualRow = db
        .prepare<[], { display_name: string; pii_scrubbed_at: string | null }>(
          `SELECT display_name, pii_scrubbed_at FROM business WHERE id = 'biz-qualified-old'`,
        )
        .get()!;
      expect(qualRow.display_name).toBe('Active Qualified Co');
      expect(qualRow.pii_scrubbed_at).toBeNull();

      // Second preview is empty (idempotent)
      expect(retention.previewTwelveMonthEligible(nowIso).totalBusinesses).toBe(0);

      // Single-prospect explicit GDPR removal works even on active prospect
      const singleRes = retention.executeSingleDeletionRequest({
        businessId: 'biz-won-old',
        reason: 'Customer GDPR request',
        nowIso,
      });
      expect(singleRes.scrubbedBusinesses).toBe(1);
      expect(retention.listDeletionRequests().length).toBe(2);
    } finally {
      db.close();
    }
  });
});
