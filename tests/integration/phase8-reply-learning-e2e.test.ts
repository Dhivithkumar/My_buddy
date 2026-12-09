import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WEIGHTS_V1 } from '../../src/core/scoring';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { CrmRepository } from '../../src/db/repo/crm-repo';
import { InsightsRepository } from '../../src/db/repo/insights-repo';
import { LearningRepository } from '../../src/db/repo/learning-repo';
import { ReplyRepository } from '../../src/db/repo/reply-repo';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-p8-learn-'));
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

describe('Phase 8 Integration: Manual Reply Logging, Corrections, Insights & Explainable Learning Loop', () => {
  it('records and corrects replies with CRM transitions, rejects duplicates, applies unsubscribe suppression, gates learning at 100 sends, and activates v2 on human approval while preserving v1 history', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'learning-e2e.db');
    const db = openDatabase({ dbPath });

    try {
      runMigrations(db);

      const now = '2026-11-27T09:00:00.000Z';
      const sentAt = '2026-11-20T10:00:00.000Z';
      const replyDate = '2026-11-22T14:00:00.000Z';

      // Ensure service row exists cleanly for opportunity FK if referenced
      db.prepare(
        `INSERT INTO service (id, code, name, description, created_at, updated_at)
         VALUES ('svc-1', 'web_booking', 'Booking & Mobile Audit', 'Improve local bookings', ?, ?)`,
      ).run(now, now);

      const insertBiz = db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, country_code, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'US', 'Sent', ?, ?)`,
      );
      const insertCp = db.prepare(
        `INSERT INTO contact_point (id, business_id, type, value, value_norm, verification_level, created_at, updated_at)
         VALUES (?, ?, 'email', ?, ?, 'published_on_official_site', ?, ?)`,
      );
      const insertOpp = db.prepare(
        `INSERT INTO opportunity (
           id, business_id, service_id, code, title, problem_text, evidence_fact_ids_json, evidence_ids_json,
           inferred, confidence, confidence_reason, missing_info_json, angle, playbook_category, playbook_version,
           status, input_fingerprint, created_at, updated_at
         ) VALUES (?, ?, 'svc-1', 'booking_gap', 'Missing Booking', 'No online scheduling', '[]', '[]',
           0, 'high', 'Verified signal', '[]', ?, ?, 1, 'active', ?, ?, ?)`,
      );
      const insertScore = db.prepare(
        `INSERT INTO score (
           id, business_id, campaign_id, total, displayed_total, components_json, weights_version, input_fingerprint, is_current, computed_at
         ) VALUES (?, ?, NULL, ?, ?, ?, 'v1', ?, 1, ?)`,
      );
      const insertDraft = db.prepare(
        `INSERT INTO draft (
           id, business_id, opportunity_id, contact_point_id, channel, tone, language, subject, body, body_html,
           status, content_hash, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'email', 'consultative', 'en', 'Quick idea', 'Hello world', '<p>Hello world</p>', 'SENT', ?, ?, ?)`,
      );
      const insertMsg = db.prepare(
        `INSERT INTO message (
           id, draft_id, business_id, contact_point_id, to_address, recipient_domain, sent_at, direction
         ) VALUES (?, ?, ?, ?, ?, 'example.com', ?, 'out')`,
      );

      // Seed 104 confirmed outbound messages across two segments cleanly
      const total = 104;
      const seedTx = db.transaction(() => {
        for (let i = 0; i < total; i++) {
          const isDental = i < 32;
          const bId = `biz-${i}`;
          const cpId = `cp-${i}`;
          const oppId = `opp-${i}`;
          const dId = `draft-${i}`;
          const mId = `msg-${i}`;
          const email = `owner${i}@example.com`;
          const components = JSON.stringify([
            {
              key: 'service_fit',
              label: 'Service Fit',
              normalizedValue: isDental ? 0.9 : 0.45,
              weight: WEIGHTS_V1.serviceFit,
              contribution: isDental ? 27 : 13.5,
              reason: 'seeded',
              supportingRef: null,
              missingInfo: [],
            },
            {
              key: 'contact_quality',
              label: 'Contact Quality',
              normalizedValue: isDental ? 0.95 : 0.25,
              weight: WEIGHTS_V1.contactQuality,
              contribution: isDental ? 19 : 5,
              reason: 'seeded',
              supportingRef: null,
              missingInfo: [],
            },
          ]);

          insertBiz.run(
            bId,
            `Clinic ${i}`,
            `clinic ${i}`,
            isDental ? 'dental_clinic' : 'bakery',
            now,
            now,
          );
          insertCp.run(cpId, bId, email, email, now, now);
          insertOpp.run(
            oppId,
            bId,
            isDental ? 'booking_gap' : 'slow_site',
            isDental ? 'dental_clinic' : 'bakery',
            `fp-${i}`,
            now,
            now,
          );
          insertScore.run(`sc-${i}`, bId, isDental ? 82 : 42, isDental ? 82 : 42, components, `fp-s-${i}`, now);
          insertDraft.run(dId, bId, oppId, cpId, `hash-${i}`, now, now);
          insertMsg.run(mId, dId, bId, cpId, email, sentAt);
        }
      });
      seedTx();

      const replyRepo = new ReplyRepository(db);
      const crmRepo = new CrmRepository(db);
      const insightsRepo = new InsightsRepository(db);
      const learningRepo = new LearningRepository(db);

      // 1. Log initial manual reply -> transitions Sent -> Replied
      const firstReply = replyRepo.recordManualReply({
        businessId: 'biz-0',
        outboundMessageId: 'msg-0',
        outcome: 'interested',
        replyDate,
        notes: 'Requested Thursday morning callback.',
      });
      expect(firstReply.status).toBe('active');
      expect(firstReply.outcome).toBe('interested');

      const timeline = crmRepo.getTimeline({ businessId: 'biz-0', limit: 20, offset: 0 });
      expect(timeline.currentStage).toBe('Replied');
      expect(timeline.activities.some((a) => a.type === 'reply')).toBe(true);

      // Duplicate active reply on same sent message must fail cleanly
      expect(() =>
        replyRepo.recordManualReply({
          businessId: 'biz-0',
          outboundMessageId: 'msg-0',
          outcome: 'meeting_requested',
          replyDate,
        }),
      ).toThrow(/already recorded/i);

      // Correction supersedes prior record & preserves CRM audit history
      const corrected = replyRepo.correctManualReply({
        replyId: firstReply.id,
        outcome: 'meeting_requested',
        replyDate: '2026-11-23T09:00:00.000Z',
        notes: 'Confirmed Zoom invite for Friday.',
        correctionReason: 'Prospect followed up with specific calendar request.',
      });
      expect(corrected.status).toBe('active');
      expect(corrected.correctedFromId).toBe(firstReply.id);

      const allRepliesBiz0 = replyRepo.listRepliesForBusiness('biz-0');
      expect(allRepliesBiz0.length).toBe(2);
      expect(allRepliesBiz0.some((r) => r.id === firstReply.id && r.status === 'corrected')).toBe(
        true,
      );

      // Logging unsubscribe also populates local suppression list
      replyRepo.recordManualReply({
        businessId: 'biz-33',
        outboundMessageId: 'msg-33',
        outcome: 'unsubscribe',
        replyDate,
      });
      const sup = db
        .prepare<[], { value_norm: string; reason: string }>(
          `SELECT value_norm, reason FROM suppression WHERE value_norm = 'owner33@example.com'`,
        )
        .get();
      expect(sup?.reason).toBe('opt_out');

      // Log positive replies across remainder of dental cohort (>= 25 positive dental replies)
      for (let i = 1; i < 28; i++) {
        replyRepo.recordManualReply({
          businessId: `biz-${i}`,
          outboundMessageId: `msg-${i}`,
          outcome: 'interested',
          replyDate,
        });
      }

      // Insights reflects real replies cleanly
      const dashboard = insightsRepo.getDashboard();
      const dentalStats = dashboard.replyRateByCategory.find(
        (c) => c.categoryCode === 'dental_clinic',
      );
      expect(dentalStats?.sentCount).toBe(32);
      expect(dentalStats?.repliedCount).toBe(28);

      // Run explainable learning analysis (>= 100 sends satisfied!)
      const analysis = learningRepo.runAnalysisAndPersist();
      expect(analysis.ready).toBe(true);
      expect(analysis.savedSuggestions.length).toBeGreaterThan(0);

      // Before human decision, active weights stay immutable at v1
      expect(learningRepo.getActiveWeightsConfig().version).toBe('v1');

      // Human accepts first suggestion -> activates v2 & preserves v1 scores in score table
      const targetSuggestion = analysis.savedSuggestions[0]!;
      const decision = learningRepo.decideSuggestion({
        suggestionId: targetSuggestion.id,
        decision: 'accept',
      });
      expect(decision.suggestion.status).toBe('accepted');
      expect(decision.activatedVersion?.version).toBe('v2');
      expect(learningRepo.getActiveWeightsConfig().version).toBe('v2');

      // Original historical score rows remain stamped with v1
      const storedScoreVersion = db
        .prepare<[], { weights_version: string }>(
          `SELECT weights_version FROM score WHERE id = 'sc-0'`,
        )
        .get();
      expect(storedScoreVersion?.weights_version).toBe('v1');
      expect(learningRepo.getWeightsForStoredVersion('v1')).toEqual(WEIGHTS_V1);
    } finally {
      db.close();
    }
  });
});
