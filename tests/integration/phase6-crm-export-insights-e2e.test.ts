import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import { UTF8_BOM } from '../../src/core/export';
import { parseDenylistDomains } from '../../src/core/normalize/domain';
import { COLLECTOR_VERSION, SOURCE_RANK } from '../../src/core/webintel/types';
import { openDatabase } from '../../src/db/client';
import { MIGRATIONS, runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { CrmRepository } from '../../src/db/repo/crm-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { InsightsRepository } from '../../src/db/repo/insights-repo';
import { ReminderRepository } from '../../src/db/repo/reminder-repo';
import { MainExporter } from '../../src/main/export/exporter';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-p6-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

const DENYLIST = parseDenylistDomains('facebook.com\njustdial.com');

describe('Phase 6 End-to-End: Migration 007 Backfill, CRM Persistence, Reminders Restart, Streamed Export & Insights', () => {
  it('migrates populated Phase 5 DB safely, persists notes/history/reminders across restarts, exports CSV/XLSX cleanly, and computes Insights', async () => {
    const workDir = createTempDir();
    const dbPath = path.join(workDir, 'phase6-e2e.db');

    // Step 1: Initialize pre-007 database (migrations 001..006 only) and seed sent + failed Phase 5 prospects
    const pre007Db = openDatabase({ dbPath });
    let sentBizId = '';
    let failedBizId = '';
    const campaignId = '01J0000000000000000CMP_P6';

    try {
      runMigrations(pre007Db, MIGRATIONS.slice(0, 6));

      pre007Db
        .prepare(
          `INSERT INTO campaign (id, name, config_json, status, created_at, updated_at)
           VALUES (?, 'Tiruppur Export Outreach', '{}', 'draft', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z')`,
        )
        .run(campaignId);

      const bizRepo = new BusinessRepository(pre007Db);
      bizRepo.ingestCandidatesBatch(
        [
          {
            sourceCode: 'osm_overpass',
            sourceRef: 'node/7001',
            recordLicence: 'ODbL-1.0',
            displayName: 'Kovai Textile Exports',
            categoryCode: 'textile_manufacturing',
            lat: 11.1,
            lon: 77.34,
            address: { street: 'Avinashi Rd', postcode: '641602' },
            city: 'Tiruppur',
            state: 'Tamil Nadu',
            countryCode: 'IN',
            phoneRaw: '+91 421 2244001',
            websiteRaw: 'https://kovaitextile.example',
            emailRaw: 'export@kovaitextile.example',
            notes: null,
            rawPayload: { tags: { name: 'Kovai Textile Exports' } },
          },
          {
            sourceCode: 'osm_overpass',
            sourceRef: 'node/7002',
            recordLicence: 'ODbL-1.0',
            displayName: 'Kumaran Auto Care',
            categoryCode: 'auto_workshop',
            lat: 11.11,
            lon: 77.35,
            address: { street: 'Palladam Rd', postcode: '641604' },
            city: 'Tiruppur',
            state: 'Tamil Nadu',
            countryCode: 'IN',
            phoneRaw: '+91 421 2244002',
            websiteRaw: null,
            emailRaw: 'service@kumaranauto.example',
            notes: null,
            rawPayload: { tags: { name: 'Kumaran Auto Care' } },
          },
        ],
        { campaignId, denylistDomains: DENYLIST },
      );

      const rows = bizRepo.listBusinesses({ campaignId, limit: 10 });
      sentBizId = rows.find((b) => b.displayName === 'Kovai Textile Exports')!.id;
      failedBizId = rows.find((b) => b.displayName === 'Kumaran Auto Care')!.id;

      const evRepo = new EvidenceRepository(pre007Db);
      const ev1 = evRepo.append({
        businessId: sentBizId,
        kind: 'http_check',
        url: 'https://kovaitextile.example',
        value: { ok: true },
        collectorVersion: COLLECTOR_VERSION,
      });

      const contactRepo = new ContactPointRepository(pre007Db);
      const cpSent = contactRepo.upsertContact({
        businessId: sentBizId,
        type: 'email',
        value: 'export@kovaitextile.example',
        valueNorm: 'export@kovaitextile.example',
        sourceEvidenceId: ev1.id,
        verificationLevel: 'published_on_official_site',
      });
      const cpFailed = contactRepo.upsertContact({
        businessId: failedBizId,
        type: 'email',
        value: 'service@kumaranauto.example',
        valueNorm: 'service@kumaranauto.example',
        verificationLevel: 'mx_present',
      });

      const factRepo = new FactRepository(pre007Db);
      factRepo.recordFact({
        businessId: sentBizId,
        key: 'website_classification',
        value: 'CONFIRMED_OFFICIAL_WEBSITE',
        evidenceIds: [ev1.id],
        confirmedBy: 'human',
        sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
        status: 'verified',
      });

      // Seed one SENT draft + confirmed message, and one FAILED draft without outbound message
      pre007Db
        .prepare(
          `INSERT INTO draft (
             id, business_id, opportunity_id, contact_point_id, channel, tone, language,
             subject, body, body_html, ai_conclusion_id, status, approved_at, content_hash,
             last_error, created_at, updated_at
           ) VALUES
             ('d_sent', ?, NULL, ?, 'email', 'consultative', 'en', 'Export B2B portal', 'Body...', '<p>Body...</p>', NULL, 'SENT', '2026-11-26T10:00:00.000Z', 'h1', NULL, '2026-11-26T09:00:00.000Z', '2026-11-26T10:05:00.000Z'),
             ('d_fail', ?, NULL, ?, 'email', 'consultative', 'en', 'Booking check', 'Body...', '<p>Body...</p>', NULL, 'FAILED', '2026-11-26T10:00:00.000Z', 'h2', '429 rate limit', '2026-11-26T09:00:00.000Z', '2026-11-26T10:05:00.000Z')`,
        )
        .run(sentBizId, cpSent.id, failedBizId, cpFailed.id);

      pre007Db
        .prepare(
          `INSERT INTO message (
             id, draft_id, business_id, contact_point_id, to_address,
             recipient_domain, gmail_message_id, gmail_thread_id, sent_at, direction
           ) VALUES ('m_sent', 'd_sent', ?, ?, 'export@kovaitextile.example', 'kovaitextile.example', 'gm_1', 'gt_1', '2026-11-26T10:05:00.000Z', 'out')`,
        )
        .run(sentBizId, cpSent.id);
    } finally {
      pre007Db.close();
    }

    // Step 2: Reopen & run Migration 007
    const dbSession1 = openDatabase({ dbPath });
    let remOverdueId = '';
    let remTodayId = '';
    try {
      const applied = runMigrations(dbSession1);
      expect(applied).toContain('007_phase6_crm_reminders_insights');

      const crm = new CrmRepository(dbSession1);
      const sentTimeline = crm.getTimeline({ businessId: sentBizId });
      expect(sentTimeline.currentStage).toBe('Sent');
      // Failed send prospect MUST stay Discovered, NOT Sent
      const failedTimeline = crm.getTimeline({ businessId: failedBizId });
      expect(failedTimeline.currentStage).toBe('Discovered');

      // Manual CRM transitions: Sent -> Replied; mark Failed one Qualified -> Lost (reason) -> Reopen
      crm.transitionStage({ businessId: sentBizId, toStage: 'Replied' });
      crm.addNote({ businessId: sentBizId, body: 'Director asked for brochure PDF next week.' });

      crm.transitionStage({ businessId: failedBizId, toStage: 'Qualified' });
      crm.transitionStage({
        businessId: failedBizId,
        toStage: 'Lost',
        reason: 'Closed workshop temporarily',
      });
      expect(crm.getTimeline({ businessId: failedBizId }).lostReason).toBe(
        'Closed workshop temporarily',
      );
      crm.transitionStage({
        businessId: failedBizId,
        toStage: 'Qualified',
        reason: 'Reopened next quarter',
      });
      expect(crm.getTimeline({ businessId: failedBizId }).lostReason).toBeNull();

      // Reminders lifecycle
      const remRepo = new ReminderRepository(dbSession1);
      const localNow = new Date();
      const yesterday = new Date(
        localNow.getFullYear(),
        localNow.getMonth(),
        localNow.getDate() - 1,
        11,
        0,
        0,
      ).toISOString();
      const todaySoon = new Date(
        localNow.getFullYear(),
        localNow.getMonth(),
        localNow.getDate(),
        22,
        0,
        0,
      ).toISOString();

      remOverdueId = remRepo.createReminder({
        businessId: sentBizId,
        dueAtIso: yesterday,
        note: 'Follow up with brochure',
        clientRequestId: 'req_1',
      }).id;
      // Same clientRequestId does not duplicate reminder
      const dup = remRepo.createReminder({
        businessId: sentBizId,
        dueAtIso: yesterday,
        note: 'Follow up with brochure',
        clientRequestId: 'req_1',
      });
      expect(dup.id).toBe(remOverdueId);

      remTodayId = remRepo.createReminder({
        businessId: failedBizId,
        dueAtIso: todaySoon,
        note: 'Verify reopening callback',
      }).id;

      remRepo.rescheduleReminder({
        reminderId: remTodayId,
        dueAtIso: new Date(
          localNow.getFullYear(),
          localNow.getMonth(),
          localNow.getDate() + 2,
          10,
          0,
          0,
        ).toISOString(),
        reason: 'Owner travelling',
      });
    } finally {
      dbSession1.close();
    }

    // Step 3: Restart DB session & verify full persistence + CSV/XLSX Export + Insights
    const dbSession2 = openDatabase({ dbPath });
    try {
      const crm2 = new CrmRepository(dbSession2);
      const timelineAfterRestart = crm2.getTimeline({ businessId: sentBizId });
      expect(timelineAfterRestart.currentStage).toBe('Replied');
      expect(
        timelineAfterRestart.activities.some(
          (a) => a.actorType === 'user' && a.body?.includes('brochure PDF'),
        ),
      ).toBe(true);

      const remRepo2 = new ReminderRepository(dbSession2);
      const todayAfterRestart = remRepo2.listToday();
      expect(todayAfterRestart.overdue.some((r) => r.id === remOverdueId)).toBe(true);
      expect(todayAfterRestart.upcoming.some((r) => r.id === remTodayId)).toBe(true);
      remRepo2.completeReminder(remOverdueId);
      expect(remRepo2.listToday().overdue).toHaveLength(0);

      // Export filtered CSV + selected XLSX + verify content & sources
      const exporter = new MainExporter(dbSession2);
      const csvPath = path.join(workDir, 'out.csv');
      const csvRes = await exporter.exportToFilePath(csvPath, {
        format: 'csv',
        mode: 'filtered',
        filters: { campaignId },
      });
      expect(csvRes.rowCount).toBe(2);
      const rawCsv = fs.readFileSync(csvPath, 'utf8');
      expect(rawCsv.startsWith(UTF8_BOM)).toBe(true);
      expect(rawCsv).toContain('Kovai Textile Exports');
      expect(rawCsv).toContain('osm_overpass:node/7001 (ODbL-1.0)');

      const xlsxPath = path.join(workDir, 'out.xlsx');
      const xlsxRes = await exporter.exportToFilePath(xlsxPath, {
        format: 'xlsx',
        mode: 'selected',
        selectedBusinessIds: [sentBizId],
      });
      expect(xlsxRes.rowCount).toBe(1);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(xlsxPath);
      expect(wb.getWorksheet('Prospects')!.rowCount).toBe(2);
      expect(wb.getWorksheet('Notes & Activity')!.rowCount).toBeGreaterThanOrEqual(3);

      // Insights verification
      const insightsRepo = new InsightsRepository(dbSession2);
      const dashboard = insightsRepo.getDashboard(campaignId);
      expect(dashboard.totalProspects).toBe(2);
      const sentStage = dashboard.funnelStages.find((s) => s.stage === 'Sent')!;
      const repliedStage = dashboard.funnelStages.find((s) => s.stage === 'Replied')!;
      expect(sentStage.reachedCount).toBe(1); // d_fail was NOT counted
      expect(repliedStage.reachedCount).toBe(1);
    } finally {
      dbSession2.close();
    }
  });
});
