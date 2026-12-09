import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { COLLECTOR_VERSION, SOURCE_RANK } from '../../src/core';

function seedMinimalBusiness(db: ReturnType<typeof openDatabase>, id = '01J0000000000000000BIZ0001') {
  db.prepare(
    `INSERT INTO business (
      id, display_name, name_norm, category_code, address_json,
      status, do_not_contact, created_at, updated_at
    ) VALUES (?, 'Test Textile Co', 'test textile', 'textile', '{}', 'discovered', 0, '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z')`,
  ).run(id);
  return id;
}

describe('Phase 3 immutable evidence, fact supersession & source hierarchy', () => {
  it('applies migration 004 and chains fact supersession cleanly with audit_log', () => {
    const db = openDatabase({ dbPath: ':memory:' });
    const migrations = runMigrations(db);
    expect(migrations).toContain('004_phase3_webintel_contacts_evidence');

    const bizId = seedMinimalBusiness(db);
    const evidenceRepo = new EvidenceRepository(db);
    const factRepo = new FactRepository(db);

    const evOsm = evidenceRepo.append({
      businessId: bizId,
      kind: 'osm_tag',
      value: { website: 'http://oldsite.in' },
      collectorVersion: COLLECTOR_VERSION,
    });
    const evSite = evidenceRepo.append({
      businessId: bizId,
      kind: 'html_signal',
      url: 'https://officialsite.in',
      value: { title: 'Test Textile Co' },
      collectorVersion: COLLECTOR_VERSION,
    });

    // Lower rank (OSM = 5) inserted first
    const fact1 = factRepo.recordFact({
      businessId: bizId,
      key: 'official_website_url',
      value: 'http://oldsite.in',
      evidenceIds: [evOsm.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.OSM_TAG,
    });
    expect(fact1?.status).toBe('observed');

    // Higher rank (CONFIRMED_OFFICIAL_WEBSITE = 2) supersedes fact1 automatically
    const fact2 = factRepo.recordFact({
      businessId: bizId,
      key: 'official_website_url',
      value: 'https://officialsite.in',
      evidenceIds: [evSite.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
    });
    expect(fact2?.hasConflict).toBe(false);

    const oldReloaded = factRepo.getById(fact1!.id);
    expect(oldReloaded?.status).toBe('superseded');
    expect(oldReloaded?.supersededById).toBe(fact2!.id);

    // Lower rank cannot overwrite higher rank
    factRepo.recordFact({
      businessId: bizId,
      key: 'official_website_url',
      value: 'http://csv-stale.in',
      evidenceIds: [evOsm.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.CSV_IMPORT,
    });
    expect(factRepo.getById(fact2!.id)?.status).toBe('observed');

    // Equal rank with differing value flags conflict without deleting old fact
    const fact3 = factRepo.recordFact({
      businessId: bizId,
      key: 'official_website_url',
      value: 'https://alternate-official.in',
      evidenceIds: [evSite.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
    });
    expect(fact3?.hasConflict).toBe(true);

    // Human verification resolves conflict cleanly and supersedes active competing rows
    const verified = factRepo.applyHumanDecision(fact3!.id, 'verify');
    expect(verified.status).toBe('verified');
    expect(verified.hasConflict).toBe(false);
    expect(verified.confirmedBy).toBe('human');
    expect(factRepo.getById(fact2!.id)?.supersededById).toBe(verified.id);

    const auditCount = db
      .prepare<[], { c: number }>("SELECT COUNT(*) AS c FROM audit_log WHERE entity = 'fact'")
      .get()?.c;
    expect(auditCount).toBeGreaterThanOrEqual(4);

    db.close();
  });

  it('rejects fact creation without backing evidence IDs', () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);
    const bizId = seedMinimalBusiness(db);
    const factRepo = new FactRepository(db);

    expect(() =>
      factRepo.recordFact({
        businessId: bizId,
        key: 'has_booking_widget',
        value: true,
        evidenceIds: [],
        confirmedBy: 'rule',
        sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
      }),
    ).toThrow(/at least one evidence ID/i);

    db.close();
  });
});
