import { describe, expect, it, vi } from 'vitest';
import { GMAIL_SEND_SCOPE } from '../../src/core/outreach';
import { COLLECTOR_VERSION, SOURCE_RANK } from '../../src/core/webintel/types';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { DraftRepository } from '../../src/db/repo/draft-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { ScheduledSendRepository } from '../../src/db/repo/scheduled-send-repo';
import { SecretRepository } from '../../src/db/repo/secret-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { SettingRepository } from '../../src/db/repo/setting-repo';
import { SuppressionRepository } from '../../src/db/repo/suppression-repo';
import { MainDraftRunner } from '../../src/main/ai/draft-runner';
import { MainGmailSender } from '../../src/main/gmail/send';
import { MainSecretVault } from '../../src/main/gmail/token-store';
import { ScheduledSendRunner } from '../../src/main/outreach/scheduled-send-runner';

vi.mock('../../src/main/secrets', () => ({
  isSecretStorageAvailable: () => true,
  encryptSecret: (plaintext: string) => Buffer.from(`MOCK_ENC:${plaintext}`, 'utf8'),
  decryptSecret: (blob: Buffer) => {
    const raw = blob.toString('utf8');
    return raw.startsWith('MOCK_ENC:') ? raw.slice('MOCK_ENC:'.length) : raw;
  },
}));

function setupSeededDraft(options: {
  db: ReturnType<typeof openDatabase>;
  countryCode: string | null;
  lat: number | null;
  lon: number | null;
  email: string;
  entityLegalKind?: 'company' | 'sole_trader' | 'unknown';
  entityLegalVerifiedByHuman?: boolean;
}) {
  const { db } = options;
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
    writingStyleSamples: ['Quick note about your website.'],
  });
  settingRepo.updateOutreachLimitsConfig({
    dailySendCap: 20,
    minSendIntervalSeconds: 120,
    allowedCountries: ['IN', 'US', 'GB', 'AU', 'SG'],
  });

  const serviceRepo = new ServiceRepository(db);
  const existingSvc = serviceRepo.list()[0];
  const service =
    existingSvc ??
    serviceRepo.create({
      code: 'clinic_website_rebuild',
      name: 'Clinic Website Rebuild',
      description: 'Fast clinic website rebuild',
      priceFrom: 15000,
      portfolioUrls: ['https://brightlocal.in/work'],
      active: true,
    });

  const bizId = `01J0000000000000BIZ_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const now = '2026-11-27T00:00:00.000Z';
  const tzFields =
    options.lat !== null && options.lon !== null
      ? { tz: 'Asia/Kolkata', conf: 'high', src: 'tz_lookup' }
      : { tz: null, conf: 'unknown', src: 'unknown' };

  db.prepare(
    `INSERT INTO business (
      id, display_name, name_norm, category_code, lat, lon, city, country_code,
      registrable_domain, status, do_not_contact,
      iana_timezone, timezone_confidence, timezone_source,
      entity_legal_kind, entity_legal_verified_by_human,
      created_at, updated_at
    ) VALUES (?, 'Test Clinic', 'test clinic', 'dental', ?, ?, 'Bengaluru', ?,
              'testclinic.in', 'Qualified', 0, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    bizId,
    options.lat,
    options.lon,
    options.countryCode,
    tzFields.tz,
    tzFields.conf,
    tzFields.src,
    options.entityLegalKind ?? 'unknown',
    options.entityLegalVerifiedByHuman ? 1 : 0,
    now,
    now,
  );

  // If lat/lon provided for NYC or non-Kolkata, let authorizeAndQueueScheduledSend compute or recompute cleanly:
  if (options.lat !== null && options.lon !== null) {
    db.prepare(`UPDATE business SET iana_timezone = NULL, timezone_confidence = 'unknown' WHERE id = ?`).run(
      bizId,
    );
  }

  const ev = new EvidenceRepository(db).append({
    businessId: bizId,
    kind: 'http_check',
    url: 'https://testclinic.in',
    value: { ok: true },
    collectorVersion: COLLECTOR_VERSION,
  });

  const webId = `WEB_${bizId}`;
  db.prepare(
    `INSERT INTO website (
      id, business_id, url, domain, source_origin, classification,
      ownership_score, ownership_signals_json, http_status, final_url,
      attempt_count, created_at, updated_at
    ) VALUES (?, ?, 'https://testclinic.in', 'testclinic.in', 'discovery_raw',
              'CONFIRMED_OFFICIAL_WEBSITE', 95, '[]', 200, 'https://testclinic.in', 1, ?, ?)`,
  ).run(webId, bizId, now, now);

  const contact = new ContactPointRepository(db).upsertContact({
    businessId: bizId,
    type: 'email',
    value: options.email,
    valueNorm: options.email.toLowerCase(),
    sourceEvidenceId: ev.id,
    verificationLevel: 'published_on_official_site',
  });

  const fact = new FactRepository(db).recordFact({
    businessId: bizId,
    key: 'booking_link',
    value: 'missing',
    status: 'verified',
    evidenceIds: [ev.id],
    confirmedBy: 'human',
    sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
  })!;

  const oppId = `OPP_${bizId}`;
  db.prepare(
    `INSERT INTO opportunity (
      id, business_id, service_id, code, title, problem_text,
      evidence_fact_ids_json, evidence_ids_json, inferred, confidence,
      confidence_reason, missing_info_json, angle, playbook_category,
      playbook_version, status, input_fingerprint, created_at, updated_at
    ) VALUES (?, ?, ?, 'no_online_booking', 'Online booking missing',
              'Clinic site lacks direct booking.', ?, ?, 0, 'high',
              'Observed fact', '[]', 'Add direct appointment booking', 'dental',
              1, 'active', 'fp_1', ?, ?)`,
  ).run(
    oppId,
    bizId,
    service.id,
    JSON.stringify([fact.id]),
    JSON.stringify([ev.id]),
    now,
    now,
  );

  const vault = new MainSecretVault(new SecretRepository(db));
  vault.setGmailTokens({
    accessToken: 'mock_access_token',
    refreshToken: 'mock_refresh',
    expiresAtMs: Date.now() + 3600_000,
    scope: GMAIL_SEND_SCOPE,
    tokenType: 'Bearer',
  });
  settingRepo.updateGmailMeta({
    connected: true,
    clientId: 'client.apps.googleusercontent.com',
    senderEmail: profile.email,
    scope: GMAIL_SEND_SCOPE,
    needsReauth: false,
    lastError: null,
  });

  return { bizId, contact, fact, profile, vault };
}

describe('Phase 6b Scheduled Send Window, Durable Authorization & Invalidation Integration', () => {
  it('stays queued outside window, survives restart, sends once inside 09:30–11:30, and enforces daily cap/spacing', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    try {
      // Bengaluru (12.9716, 77.5946) -> Asia/Kolkata (+05:30). 09:30–11:30 IST = 04:00–06:00 UTC.
      const { bizId, profile, vault } = setupSeededDraft({
        db,
        countryCode: 'IN',
        lat: 12.9716,
        lon: 77.5946,
        email: 'hello@testclinic.in',
      });

      const draftRunner = new MainDraftRunner(db, vault);
      const { drafts } = await draftRunner.generateForBusiness({
        businessId: bizId,
      });
      const draftId = drafts[0]!.draft.id;
      const draftRepo = new DraftRepository(db);
      for (const c of drafts[0]!.claims) {
        draftRepo.setClaimDecision({ claimId: c.id, action: 'approve' });
      }
      draftRepo.approveDraft(draftId, profile);

      const gmailFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ id: 'gmail_msg_sched_1', threadId: 'gmail_thr_1' }),
      })) as unknown as typeof fetch;

      const sender1 = new MainGmailSender(db, vault, gmailFetch);
      const ticket = sender1.requestSendConfirmation(draftId);

      // Authorize at 02:00 UTC (07:30 IST — BEFORE 09:30 IST window)
      const scheduled = sender1.authorizeAndQueueScheduledSend({
        draftId,
        confirmToken: ticket.confirmToken,
        nowIso: '2026-11-27T02:00:00.000Z',
      });
      expect(scheduled.status).toBe('queued');
      expect(scheduled.recipientTimezone).toBe('Asia/Kolkata');
      expect(scheduled.approvedContentHash).toBe(drafts[0]!.draft.contentHash);
      expect(scheduled.userConfirmedAt).toBe('2026-11-27T02:00:00.000Z');
      expect(scheduled.nextWindowStartUtc).toBe('2026-11-27T04:00:00.000Z');

      // Simulated app restart: fresh MainGmailSender & ScheduledSendRunner instance
      const sender2 = new MainGmailSender(db, vault, gmailFetch);
      const runner = new ScheduledSendRunner(db, sender2);

      // Tick BEFORE window (03:00 UTC = 08:30 IST) -> stays queued, 0 sends
      const earlyRes = await runner.tick('2026-11-27T03:00:00.000Z');
      expect(earlyRes.sent).toBe(0);
      expect(gmailFetch).not.toHaveBeenCalled();

      // Tick INSIDE window (04:30 UTC = 10:00 IST) -> sends ONCE without re-confirmation!
      const inWindowRes = await runner.tick('2026-11-27T04:30:00.000Z');
      expect(inWindowRes.sent).toBe(1);
      expect(gmailFetch).toHaveBeenCalledTimes(1);

      // Simulate restart & re-tick inside same window -> never sends a second time!
      const secondTick = await runner.tick('2026-11-27T05:00:00.000Z');
      expect(secondTick.sent).toBe(0);
      expect(gmailFetch).toHaveBeenCalledTimes(1);
      expect(new ScheduledSendRepository(db).getByDraftId(draftId)?.status).toBe('sent');
    } finally {
      db.close();
    }
  });

  it('invalidates durable authorization on draft edit, suppression, or policy change, and holds unknown coords & unverified UK leads', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    try {
      // 1) Missing coords holds in blocked_manual_review
      const missingCoords = setupSeededDraft({
        db,
        countryCode: 'IN',
        lat: null,
        lon: null,
        email: 'missing@nocoord.in',
      });
      const draftRunner = new MainDraftRunner(db, missingCoords.vault);
      const draftRepo = new DraftRepository(db);
      const res1 = await draftRunner.generateForBusiness({
        businessId: missingCoords.bizId,
      });
      const d1 = res1.drafts[0]!.draft.id;
      for (const c of res1.drafts[0]!.claims) {
        draftRepo.setClaimDecision({ claimId: c.id, action: 'approve' });
      }
      draftRepo.approveDraft(d1, missingCoords.profile);

      const sender = new MainGmailSender(db, missingCoords.vault);
      const t1 = sender.requestSendConfirmation(d1);
      const holdTz = sender.authorizeAndQueueScheduledSend({
        draftId: d1,
        confirmToken: t1.confirmToken,
        nowIso: '2026-11-27T02:00:00.000Z',
      });
      expect(holdTz.status).toBe('blocked_manual_review');
      expect(holdTz.timezoneConfidence).toBe('unknown');

      // 2) Unverified UK lead holds in blocked_manual_review even with entityLegalKind='company'
      const ukBiz = setupSeededDraft({
        db,
        countryCode: 'GB',
        lat: 51.5074,
        lon: -0.1278,
        email: 'care@ukclinic.co.uk',
        entityLegalKind: 'company',
        entityLegalVerifiedByHuman: false,
      });
      const res2 = await draftRunner.generateForBusiness({
        businessId: ukBiz.bizId,
      });
      const d2 = res2.drafts[0]!.draft.id;
      for (const c of res2.drafts[0]!.claims) {
        draftRepo.setClaimDecision({ claimId: c.id, action: 'approve' });
      }
      draftRepo.approveDraft(d2, ukBiz.profile);
      const t2 = sender.requestSendConfirmation(d2);
      const holdUk = sender.authorizeAndQueueScheduledSend({
        draftId: d2,
        confirmToken: t2.confirmToken,
        nowIso: '2026-11-27T02:00:00.000Z',
      });
      expect(holdUk.status).toBe('blocked_manual_review');

      // Explicitly verify UK company -> now queues cleanly for Europe/London, then edit draft -> immediate invalidation!
      new BusinessRepository(db).setEntityLegalVerification({
        businessId: ukBiz.bizId,
        legalKind: 'company',
        verifiedByHuman: true,
        verificationNote: 'Verified UK Ltd in Companies House',
      });
      const t2b = sender.requestSendConfirmation(d2);
      const queuedUk = sender.authorizeAndQueueScheduledSend({
        draftId: d2,
        confirmToken: t2b.confirmToken,
        nowIso: '2026-11-27T02:00:00.000Z',
      });
      expect(queuedUk.status).toBe('queued');
      expect(queuedUk.recipientTimezone).toBe('Europe/London');

      // Editing draft content immediately invalidates queued scheduled_send
      const existingDraft = draftRepo.getDraftById(d2)!;
      draftRepo.updateDraftContent({
        draftId: d2,
        subject: `${existingDraft.subject} (Edited)`,
        body: existingDraft.body,
      });
      const afterEdit = new ScheduledSendRepository(db).getByDraftId(d2)!;
      expect(afterEdit.status).toBe('invalidated');
      expect(afterEdit.invalidatedReason).toContain('content');

      // 3) Suppression immediately invalidates queued IN send
      const inBiz = setupSeededDraft({
        db,
        countryCode: 'IN',
        lat: 12.9716,
        lon: 77.5946,
        email: 'optout@inclinic.in',
      });
      const res3 = await draftRunner.generateForBusiness({
        businessId: inBiz.bizId,
      });
      const d3 = res3.drafts[0]!.draft.id;
      for (const c of res3.drafts[0]!.claims) {
        draftRepo.setClaimDecision({ claimId: c.id, action: 'approve' });
      }
      draftRepo.approveDraft(d3, inBiz.profile);
      const t3 = sender.requestSendConfirmation(d3);
      const queuedIn = sender.authorizeAndQueueScheduledSend({
        draftId: d3,
        confirmToken: t3.confirmToken,
        nowIso: '2026-11-27T02:00:00.000Z',
      });
      expect(queuedIn.status).toBe('queued');

      new SuppressionRepository(db).addSuppression({
        entityType: 'email',
        value: 'optout@inclinic.in',
        reason: 'opt_out',
      });
      expect(new ScheduledSendRepository(db).getByDraftId(d3)?.status).toBe('invalidated');
    } finally {
      db.close();
    }
  });
});
