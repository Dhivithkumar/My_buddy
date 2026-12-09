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
});
