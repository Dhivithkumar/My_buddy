import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { HomeRepository } from '../../src/db/repo/home-repo';
import { IntelQueryRepository } from '../../src/db/repo/intel-query-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { validateSafeWaMeExternalUrl } from '../../src/main/security';
import {
  parseListProspectsInput,
  parseOpenExternalWaMeInput,
  parseQuickAddPresetServicesInput,
} from '../../src/shared/ipc-validation';

const openDbs: SqliteDatabase[] = [];

function createTestDb(): SqliteDatabase {
  const db = openDatabase({ dbPath: ':memory:' });
  runMigrations(db);
  openDbs.push(db);
  return db;
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe('Milestone 1: Home Summary, Quick Filters, Service Presets & WhatsApp External Guard', () => {
  it('validates strictly https://wa.me/<digits> external links and rejects unsafe schemes/hosts', () => {
    expect(
      validateSafeWaMeExternalUrl('https://wa.me/919876543210?text=Hello%20Team'),
    ).toBe('https://wa.me/919876543210?text=Hello+Team');

    expect(() => validateSafeWaMeExternalUrl('http://wa.me/919876543210')).toThrow(/https:\/\/wa\.me/i);
    expect(() => validateSafeWaMeExternalUrl('https://evil.example.com/919876543210')).toThrow(
      /wa\.me/i,
    );
    expect(() => validateSafeWaMeExternalUrl('https://wa.me/../../etc/passwd')).toThrow(
      /E\.164/i,
    );
    expect(() => validateSafeWaMeExternalUrl('javascript:alert(1)')).toThrow();
  });

  it('validates new Milestone 1 IPC schemas strictly', () => {
    expect(() =>
      parseOpenExternalWaMeInput({ url: 'https://wa.me/919876543210', extra: true }),
    ).toThrow(/Unrecognized key/i);

    expect(() => parseQuickAddPresetServicesInput({ presetCodes: [] })).toThrow(
      /Select at least one service preset/i,
    );

    const parsed = parseListProspectsInput({ quickFilter: 'best_opportunities' });
    expect(parsed.quickFilter).toBe('best_opportunities');

    const parsedNoSiteEmail = parseListProspectsInput({
      quickFilter: 'no_website_with_email',
      contactQuality: 'has_email',
    });
    expect(parsedNoSiteEmail.quickFilter).toBe('no_website_with_email');
    expect(parsedNoSiteEmail.contactQuality).toBe('has_email');

    expect(() =>
      parseListProspectsInput({ quickFilter: 'hacked_filter' }),
    ).toThrow(/Invalid IPC payload/i);
  });

  it('idempotently adds & reactivates service presets and computes real Home summary metrics', () => {
    const db = createTestDb();
    const serviceRepo = new ServiceRepository(db);
    const homeRepo = new HomeRepository(db);

    const initial = homeRepo.getSummary();
    expect(initial.totalBusinesses).toBe(0);
    expect(initial.onboarding.activeServiceCount).toBe(0);
    expect(initial.onboarding.hasProfile).toBe(false);

    const first = serviceRepo.quickAddPresets(['business_website', 'website_redesign']);
    expect(first).toHaveLength(2);

    // Deactivate one and re-run quickAddPresets — should reactivate instead of duplicating
    serviceRepo.setActive(first[0]!.id, false);
    const second = serviceRepo.quickAddPresets(['business_website', 'website_redesign']);
    expect(second).toHaveLength(2);
    expect(second.every((s) => s.active)).toBe(true);
    expect(serviceRepo.list()).toHaveLength(2);

    const updated = homeRepo.getSummary();
    expect(updated.onboarding.activeServiceCount).toBe(2);
  });

  it('supports all 11 beginner-friendly Leads quickFilter presets cleanly in SQL', () => {
    const db = createTestDb();
    const intelRepo = new IntelQueryRepository(db);
    const now = new Date().toISOString();

    // Seed two diverse businesses: b1 (no website, verified email, score 82, Qualified, due reminder)
    // and b2 (outdated website, phone only, Replied, active opportunity)
    db.prepare(
      `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('b1', 'Alpha NoSite', 'alpha nosite', 'dental', 'Tiruppur', 'IN', 'Qualified', now, now);

    db.prepare(
      `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('b2', 'Beta Outdated', 'beta outdated', 'restaurant', 'Coimbatore', 'IN', 'Replied', now, now);

    db.prepare(
      `INSERT INTO website (id, business_id, url, domain, source_origin, classification, ownership_score, ownership_signals_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('w1', 'b1', 'https://none.invalid', 'none.invalid', 'osm_tag', 'NO_WEBSITE_FOUND', 0, '{}', now, now);

    db.prepare(
      `INSERT INTO website (id, business_id, url, domain, source_origin, classification, ownership_score, ownership_signals_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('w2', 'b2', 'https://beta.in', 'beta.in', 'osm_tag', 'WEBSITE_POSSIBLY_OUTDATED', 85, '{}', now, now);

    db.prepare(
      `INSERT INTO contact_point (id, business_id, type, value, value_norm, verification_level, is_primary, suppressed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('c1', 'b1', 'email', 'hello@alpha.in', 'hello@alpha.in', 'human_confirmed', 1, 0, now, now);

    db.prepare(
      `INSERT INTO contact_point (id, business_id, type, value, value_norm, verification_level, is_primary, suppressed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('c2', 'b2', 'phone', '+919876543210', '+919876543210', 'syntax_valid', 1, 0, now, now);

    db.prepare(
      `INSERT INTO score (id, business_id, campaign_id, total, displayed_total, components_json, weights_version, input_fingerprint, is_current, computed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run('s1', 'b1', null, 82, 82, '[]', 'v1', 'fp1', now);

    db.prepare(
      `INSERT INTO reminder (id, business_id, due_at, note, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    ).run('r1', 'b1', now, 'Call clinic owner', now, now);

    db.prepare(
      `INSERT INTO opportunity (id, business_id, service_id, code, title, problem_text, evidence_fact_ids_json, evidence_ids_json, inferred, confidence, confidence_reason, missing_info_json, angle, playbook_category, playbook_version, status, input_fingerprint, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, '[]', '[]', 0, 'high', 'Verified signals', '[]', 'redesign', 'restaurant', 1, 'active', 'fp2', ?, ?)`,
    ).run('o2', 'b2', 'outdated_site', 'Redesign Outdated Site', 'Site lacks HTTPS', now, now);

    expect(intelRepo.listProspects({ quickFilter: 'no_website' }).items.map((i) => i.business.id)).toEqual(['b1']);
    expect(intelRepo.listProspects({ quickFilter: 'outdated_website' }).items.map((i) => i.business.id)).toEqual(['b2']);
    expect(intelRepo.listProspects({ quickFilter: 'website_problems' }).totalCount).toBe(2);
    expect(intelRepo.listProspects({ quickFilter: 'verified_email' }).items.map((i) => i.business.id)).toEqual(['b1']);
    expect(intelRepo.listProspects({ quickFilter: 'phone_or_whatsapp' }).items.map((i) => i.business.id)).toEqual(['b2']);
    expect(intelRepo.listProspects({ quickFilter: 'high_score' }).items.map((i) => i.business.id)).toEqual(['b1']);
    expect(intelRepo.listProspects({ quickFilter: 'not_contacted' }).items.map((i) => i.business.id)).toEqual(['b1']);
    expect(intelRepo.listProspects({ quickFilter: 'contacted' }).items.map((i) => i.business.id)).toEqual(['b2']);
    expect(intelRepo.listProspects({ quickFilter: 'replied' }).items.map((i) => i.business.id)).toEqual(['b2']);
    expect(intelRepo.listProspects({ quickFilter: 'followup_due' }).items.map((i) => i.business.id)).toEqual(['b1']);
    expect(intelRepo.listProspects({ quickFilter: 'best_opportunities' }).totalCount).toBe(2);
  });

  it('filters no_website_with_email and has_email while excluding non-NO_WEBSITE_FOUND classifications', () => {
    const db = createTestDb();
    const intelRepo = new IntelQueryRepository(db);
    const now = new Date().toISOString();

    const insertBusiness = db.prepare(
      `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Qualified', ?, ?)`,
    );
    const insertWebsite = db.prepare(
      `INSERT INTO website (id, business_id, url, domain, source_origin, classification, ownership_score, ownership_signals_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'osm_tag', ?, ?, '{}', ?, ?)`,
    );
    const insertContact = db.prepare(
      `INSERT INTO contact_point (id, business_id, type, value, value_norm, verification_level, is_primary, suppressed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    );

    // b_mx: NO_WEBSITE_FOUND + mx_present email (no source_evidence_id) -> included in no_website_with_email & has_email
    insertBusiness.run('b_mx', 'NoSite MX', 'nosite mx', 'dental', 'Austin', 'US', now, now);
    insertWebsite.run('w_mx', 'b_mx', 'https://none.invalid', 'none.invalid', 'NO_WEBSITE_FOUND', 0, now, now);
    insertContact.run('c_mx', 'b_mx', 'email', 'mx@nosite.test', 'mx@nosite.test', 'mx_present', 0, now, now);

    // b_syn: NO_WEBSITE_FOUND + syntax_valid email -> included in no_website_with_email & has_email (not sendable_email)
    insertBusiness.run('b_syn', 'NoSite Syntax', 'nosite syntax', 'dental', 'Austin', 'US', now, now);
    insertWebsite.run('w_syn', 'b_syn', 'https://none.invalid', 'none.invalid', 'NO_WEBSITE_FOUND', 0, now, now);
    insertContact.run('c_syn', 'b_syn', 'email', 'syn@nosite.test', 'syn@nosite.test', 'syntax_valid', 0, now, now);

    // b_hc: NO_WEBSITE_FOUND + human_confirmed email -> included in no_website_with_email, has_email & sendable_email
    insertBusiness.run('b_hc', 'NoSite Confirmed', 'nosite confirmed', 'dental', 'Austin', 'US', now, now);
    insertWebsite.run('w_hc', 'b_hc', 'https://none.invalid', 'none.invalid', 'NO_WEBSITE_FOUND', 0, now, now);
    insertContact.run('c_hc', 'b_hc', 'email', 'hc@nosite.test', 'hc@nosite.test', 'human_confirmed', 0, now, now);

    // b_phone: NO_WEBSITE_FOUND + phone only -> included in no_website, excluded from no_website_with_email & has_email
    insertBusiness.run('b_phone', 'NoSite PhoneOnly', 'nosite phoneonly', 'dental', 'Austin', 'US', now, now);
    insertWebsite.run('w_phone', 'b_phone', 'https://none.invalid', 'none.invalid', 'NO_WEBSITE_FOUND', 0, now, now);
    insertContact.run('c_phone', 'b_phone', 'phone', '+15125550100', '+15125550100', 'syntax_valid', 0, now, now);

    // b_inv: NO_WEBSITE_FOUND + invalid/suppressed email -> excluded from no_website_with_email & has_email
    insertBusiness.run('b_inv', 'NoSite InvalidEmail', 'nosite invalidemail', 'dental', 'Austin', 'US', now, now);
    insertWebsite.run('w_inv', 'b_inv', 'https://none.invalid', 'none.invalid', 'NO_WEBSITE_FOUND', 0, now, now);
    insertContact.run('c_inv1', 'b_inv', 'email', 'bad@nosite.test', 'bad@nosite.test', 'invalid', 0, now, now);
    insertContact.run('c_inv2', 'b_inv', 'email', 'sup@nosite.test', 'sup@nosite.test', 'mx_present', 1, now, now);

    // b_insuf: INSUFFICIENT_EVIDENCE + email -> excluded from no_website & no_website_with_email, included in has_email
    insertBusiness.run('b_insuf', 'Insufficient Ev', 'insufficient ev', 'dental', 'Austin', 'US', now, now);
    insertWebsite.run('w_insuf', 'b_insuf', 'https://none.invalid', 'none.invalid', 'INSUFFICIENT_EVIDENCE', 0, now, now);
    insertContact.run('c_insuf', 'b_insuf', 'email', 'info@insuf.test', 'info@insuf.test', 'mx_present', 0, now, now);

    // b_inacc: WEBSITE_INACCESSIBLE + email -> excluded from no_website & no_website_with_email
    insertBusiness.run('b_inacc', 'Inaccessible Site', 'inaccessible site', 'dental', 'Austin', 'US', now, now);
    insertWebsite.run('w_inacc', 'b_inacc', 'https://down.test', 'down.test', 'WEBSITE_INACCESSIBLE', 60, now, now);
    insertContact.run('c_inacc', 'b_inacc', 'email', 'info@down.test', 'info@down.test', 'mx_present', 0, now, now);

    // b_conf: CONFIRMED_OFFICIAL_WEBSITE (e.g. different-named site caught in Phase 2) + email -> excluded from no_website & no_website_with_email
    insertBusiness.run('b_conf', 'Confirmed DiffName', 'confirmed diffname', 'dental', 'Austin', 'US', now, now);
    insertWebsite.run('w_conf', 'b_conf', 'https://brand-group.test', 'brand-group.test', 'CONFIRMED_OFFICIAL_WEBSITE', 92, now, now);
    insertContact.run('c_conf', 'b_conf', 'email', 'hello@brand-group.test', 'hello@brand-group.test', 'published_on_official_site', 0, now, now);

    const noWebsiteIds = intelRepo
      .listProspects({ quickFilter: 'no_website', sortBy: 'name_asc' })
      .items.map((i) => i.business.id);
    expect(noWebsiteIds).toEqual(['b_hc', 'b_inv', 'b_mx', 'b_phone', 'b_syn']);

    const noWebsiteWithEmailIds = intelRepo
      .listProspects({ quickFilter: 'no_website_with_email', sortBy: 'name_asc' })
      .items.map((i) => i.business.id);
    expect(noWebsiteWithEmailIds).toEqual(['b_hc', 'b_mx', 'b_syn']);

    const combinedIds = intelRepo
      .listProspects({
        websiteClassification: 'NO_WEBSITE_FOUND',
        contactQuality: 'has_email',
        sortBy: 'name_asc',
      })
      .items.map((i) => i.business.id);
    expect(combinedIds).toEqual(['b_hc', 'b_mx', 'b_syn']);

    const hasEmailIds = intelRepo
      .listProspects({ contactQuality: 'has_email', sortBy: 'name_asc' })
      .items.map((i) => i.business.id);
    expect(hasEmailIds).toEqual(['b_conf', 'b_inacc', 'b_insuf', 'b_hc', 'b_mx', 'b_syn']);

    const sendableEmailIds = intelRepo
      .listProspects({ contactQuality: 'sendable_email', sortBy: 'name_asc' })
      .items.map((i) => i.business.id);
    expect(sendableEmailIds).toEqual(['b_conf', 'b_hc']);
  });

  it('prefers active non-invalid email over phone and social in best_contact_value', () => {
    const db = createTestDb();
    const intelRepo = new IntelQueryRepository(db);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, status, created_at, updated_at)
       VALUES (?, ?, ?, 'dental', 'Austin', 'US', 'Qualified', ?, ?)`,
    ).run('b_pref', 'Email Preferred', 'email preferred', now, now);

    db.prepare(
      `INSERT INTO website (id, business_id, url, domain, source_origin, classification, ownership_score, ownership_signals_json, created_at, updated_at)
       VALUES (?, ?, 'https://none.invalid', 'none.invalid', 'osm_tag', 'NO_WEBSITE_FOUND', 0, '{}', ?, ?)`,
    ).run('w_pref', 'b_pref', now, now);

    // Primary phone and social exist alongside a syntax_valid (non-MX) email
    const insertContact = db.prepare(
      `INSERT INTO contact_point (id, business_id, type, value, value_norm, verification_level, is_primary, suppressed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertContact.run('cp_phone', 'b_pref', 'phone', '+15125550199', '+15125550199', 'syntax_valid', 1, 0, now, now);
    insertContact.run('cp_social', 'b_pref', 'social', 'https://instagram.com/pref', 'https://instagram.com/pref', 'syntax_valid', 0, 0, now, now);
    insertContact.run('cp_email', 'b_pref', 'email', 'owner@pref.test', 'owner@pref.test', 'syntax_valid', 0, 0, now, now);

    // Also add an invalid email on a phone-only business to ensure invalid emails do not win
    db.prepare(
      `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, status, created_at, updated_at)
       VALUES (?, ?, ?, 'dental', 'Austin', 'US', 'Qualified', ?, ?)`,
    ).run('b_inv_email', 'Invalid Email Fallback', 'invalid email fallback', now, now);
    insertContact.run('cp_inv_email', 'b_inv_email', 'email', 'bad@pref.test', 'bad@pref.test', 'invalid', 1, 0, now, now);
    insertContact.run('cp_valid_phone', 'b_inv_email', 'phone', '+15125550188', '+15125550188', 'syntax_valid', 0, 0, now, now);

    const prefResult = intelRepo.listProspects({ quickFilter: 'no_website_with_email' });
    expect(prefResult.items).toHaveLength(1);
    expect(prefResult.items[0]!.bestContactValue).toBe('owner@pref.test');
    expect(prefResult.items[0]!.bestContactType).toBe('email');
    expect(prefResult.items[0]!.bestContactVerification).toBe('syntax_valid');

    const fallbackResult = intelRepo.listProspects({ search: 'Invalid Email Fallback' });
    expect(fallbackResult.items).toHaveLength(1);
    expect(fallbackResult.items[0]!.bestContactValue).toBe('+15125550188');
    expect(fallbackResult.items[0]!.bestContactType).toBe('phone');
  });
});
