import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndValidateCategories } from '../../src/core/catalog/category-loader';
import { loadAllPlaybooks } from '../../src/core/catalog/playbook-loader';
import { parseDenylistDomains } from '../../src/core/normalize/domain';
import { openDatabase } from '../../src/db/client';
import { JobRepository } from '../../src/db/job-repo';
import { runMigrations } from '../../src/db/migrate';
import { AreaCacheRepository } from '../../src/db/repo/area-cache-repo';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { IntelQueryRepository } from '../../src/db/repo/intel-query-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { ScoreRepository } from '../../src/db/repo/score-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { COLLECTOR_VERSION, SOURCE_RANK } from '../../src/core/webintel/types';
import {
  executeOpportunityMatchJob,
  executeScoringRunJob,
  NonRetryableJobError,
} from '../../src/worker/jobs/opportunity-scoring-job';

const DATA_DIR = path.resolve(__dirname, '../../data');
const CATEGORIES_JSON = fs.readFileSync(path.join(DATA_DIR, 'categories.json'), 'utf8');
const DENYLIST = parseDenylistDomains('facebook.com\njustdial.com');

function seedWorkspaceCatalog(db: ReturnType<typeof openDatabase>) {
  const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
  const serviceRepo = new ServiceRepository(db);
  const service = serviceRepo.create({
    code: 'clinic_website_rebuild',
    name: 'Clinic Website Rebuild',
    description: 'Fast accessible clinic site with appointment request flow',
    priceFrom: 15000,
    portfolioUrls: [],
    active: true,
  });

  const playbooksDir = path.join(DATA_DIR, 'playbooks');
  const rawFiles: Record<string, string> = {};
  for (const f of fs.readdirSync(playbooksDir).filter((name) => name.endsWith('.json'))) {
    rawFiles[f] = fs.readFileSync(path.join(playbooksDir, f), 'utf8');
  }
  const bundle = loadAllPlaybooks(rawFiles, CATEGORIES_JSON, [service]);
  const playbookRepo = new PlaybookRepository(db);
  playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));

  return { categories, service };
}

describe('Phase 4 end-to-end opportunity matching, scoring, persistence & Prospect UI query', () => {
  it('executes opportunity.match + scoring.run, supports Prospect filters/sorting, preserves history, and avoids redundant recalculation', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);
    const { categories, service } = seedWorkspaceCatalog(db);

    const campaignId = '01J0000000000000000CMP_P4';
    db.prepare(
      `INSERT INTO campaign (id, name, config_json, status, created_at, updated_at)
       VALUES (?, 'Region Beta Dental Campaign', ?, 'draft', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z')`,
    ).run(
      campaignId,
      JSON.stringify({
        locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Sampletown' }],
        categoryCodes: ['dental'],
        serviceCodes: [service.code],
        targetCount: 50,
        websiteFilter: 'all',
        minScore: 40,
        contactRequirement: 'any',
      }),
    );

    const areaCacheRepo = new AreaCacheRepository(db);
    areaCacheRepo.saveArea({
      queryKey: 'sampletown|tamil nadu|india',
      displayName: 'Sampletown, Tamil Nadu, India',
      osmRelationId: 12345,
      countryCode: 'IN',
      bbox: { minLon: 76.9, minLat: 10.95, maxLon: 77.05, maxLat: 11.1 },
    });

    const businessRepo = new BusinessRepository(db);
    businessRepo.ingestCandidatesBatch(
      [
        {
          sourceCode: 'osm_overpass',
          sourceRef: 'node/4001',
          recordLicence: 'ODbL-1.0',
          displayName: 'Alpha Dental Care',
          categoryCode: 'dental',
          lat: 11.01,
          lon: 76.96,
          address: { street: 'Cross Cut Road', postcode: '641012' },
          city: 'Sampletown',
          state: 'Tamil Nadu',
          countryCode: 'IN',
          phoneRaw: '+91 422 2233445',
          websiteRaw: 'https://alphadental.example',
          emailRaw: 'hello@alphadental.example',
          notes: null,
          rawPayload: { tags: { name: 'Alpha Dental Care' } },
        },
        {
          sourceCode: 'osm_overpass',
          sourceRef: 'node/4002',
          recordLicence: 'ODbL-1.0',
          displayName: 'Beta Dental Care',
          categoryCode: 'dental',
          lat: 11.02,
          lon: 76.97,
          address: { street: 'Race Course', postcode: '641018' },
          city: 'Sampletown',
          state: 'Tamil Nadu',
          countryCode: 'IN',
          phoneRaw: '+91 422 2233999',
          websiteRaw: null,
          emailRaw: null,
          notes: null,
          rawPayload: { tags: { name: 'Beta Dental Care' } },
        },
      ],
      { campaignId, denylistDomains: DENYLIST, fallbackCountryCode: 'IN' },
    );

    const businesses = businessRepo.listBusinesses({ campaignId });
    const alpha = businesses.find((b) => b.displayName === 'Alpha Dental Care')!;
    const beta = businesses.find((b) => b.displayName === 'Beta Dental Care')!;

    // Seed Phase 3 Evidence, Contacts & Facts (two independent evidence items for Alpha)
    const evRepo = new EvidenceRepository(db);
    const factRepo = new FactRepository(db);
    const contactRepo = new ContactPointRepository(db);

    const evAlphaHttp = evRepo.append({
      businessId: alpha.id,
      kind: 'http_check',
      url: 'https://alphadental.example',
      value: { status: 200, https: true },
      collectorVersion: COLLECTOR_VERSION,
    });
    const evAlphaHtml = evRepo.append({
      businessId: alpha.id,
      kind: 'html_signal',
      url: 'https://alphadental.example',
      value: { hasBooking: false, viewportMeta: true },
      collectorVersion: COLLECTOR_VERSION,
    });

    factRepo.recordFact({
      businessId: alpha.id,
      key: 'website_classification',
      value: 'CONFIRMED_OFFICIAL_WEBSITE',
      evidenceIds: [evAlphaHttp.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
    });
    factRepo.recordFact({
      businessId: alpha.id,
      key: 'official_website_url',
      value: 'https://alphadental.example',
      evidenceIds: [evAlphaHttp.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
    });
    factRepo.recordFact({
      businessId: alpha.id,
      key: 'has_booking_widget',
      value: false,
      evidenceIds: [evAlphaHtml.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
    });
    factRepo.recordFact({
      businessId: alpha.id,
      key: 'outdated_signals_count',
      value: 0,
      evidenceIds: [evAlphaHttp.id, evAlphaHtml.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.DIRECT_TECHNICAL,
    });

    contactRepo.upsertContact({
      businessId: alpha.id,
      type: 'email',
      value: 'hello@alphadental.example',
      valueNorm: 'hello@alphadental.example',
      sourceEvidenceId: evAlphaHtml.id,
      verificationLevel: 'published_on_official_site',
    });
    contactRepo.upsertContact({
      businessId: alpha.id,
      type: 'phone',
      value: '+91 422 2233445',
      valueNorm: '+914222233445',
      sourceEvidenceId: evAlphaHtml.id,
      verificationLevel: 'published_on_official_site',
    });

    // Beta: NO_WEBSITE_FOUND + phone only
    const evBetaOsm = evRepo.append({
      businessId: beta.id,
      kind: 'osm_tag',
      value: { tags: { name: 'Beta Dental Care' } },
      collectorVersion: COLLECTOR_VERSION,
    });
    const evBetaCheck = evRepo.append({
      businessId: beta.id,
      kind: 'http_check',
      value: { candidatesChecked: 0 },
      collectorVersion: COLLECTOR_VERSION,
    });
    factRepo.recordFact({
      businessId: beta.id,
      key: 'website_classification',
      value: 'NO_WEBSITE_FOUND',
      evidenceIds: [evBetaOsm.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.DIRECT_TECHNICAL,
    });
    factRepo.recordFact({
      businessId: beta.id,
      key: 'no_website_found_in_checked_sources',
      value: true,
      evidenceIds: [evBetaCheck.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.DIRECT_TECHNICAL,
    });
    contactRepo.upsertContact({
      businessId: beta.id,
      type: 'phone',
      value: '+91 422 2233999',
      valueNorm: '+914222233999',
      sourceEvidenceId: evBetaOsm.id,
      verificationLevel: 'syntax_valid',
    });

    const controller = new AbortController();
    const match1 = await executeOpportunityMatchJob(
      db,
      { categories },
      { campaignId },
      controller.signal,
    );
    expect(match1.processed).toBe(2);
    expect(match1.updatedBusinesses).toBe(2);

    const score1 = await executeScoringRunJob(
      db,
      { categories },
      { campaignId },
      controller.signal,
    );
    expect(score1.processed).toBe(2);
    expect(score1.recalculatedCount).toBe(2);

    // Rerunning with unchanged inputs performs 0 unnecessary writes
    const matchRepeat = await executeOpportunityMatchJob(
      db,
      { categories },
      { campaignId },
      controller.signal,
    );
    expect(matchRepeat.updatedBusinesses).toBe(0);
    const scoreRepeat = await executeScoringRunJob(
      db,
      { categories },
      { campaignId },
      controller.signal,
    );
    expect(scoreRepeat.recalculatedCount).toBe(0);

    // Inspect Prospects table filters, sorting & bundle
    const intelRepo = new IntelQueryRepository(db);
    const allProspects = intelRepo.listProspects({ campaignId, sortBy: 'score_desc' });
    expect(allProspects.totalCount).toBe(2);
    expect(allProspects.items[0]?.business.id).toBe(beta.id); // Beta 92 vs Alpha 84 (25+4+20+15+10+10=84 vs 25+20+12+15+10+10=92!)
    expect(allProspects.items[0]?.scoreDisplayed).toBe(92);
    expect(allProspects.items[1]?.scoreDisplayed).toBe(84);

    const emailFiltered = intelRepo.listProspects({
      campaignId,
      contactQuality: 'sendable_email',
    });
    expect(emailFiltered.totalCount).toBe(1);
    expect(emailFiltered.items[0]?.business.id).toBe(alpha.id);

    const bundleAlpha = intelRepo.getBusinessIntelBundle(alpha.id, campaignId);
    expect(bundleAlpha.opportunities[0]?.code).toBe('dental_no_booking');
    expect(bundleAlpha.opportunities[0]?.confidence).toBe('high');
    expect(bundleAlpha.currentScore?.displayedTotal).toBe(84);

    // Updating a fact triggers fresh recalculation and preserves score history!
    const evNewOutdated = evRepo.append({
      businessId: alpha.id,
      kind: 'html_signal',
      url: 'https://alphadental.example',
      value: { copyrightYear: 2018 },
      collectorVersion: COLLECTOR_VERSION,
    });
    factRepo.recordFact({
      businessId: alpha.id,
      key: 'outdated_signals_count',
      value: 2,
      evidenceIds: [evAlphaHttp.id, evNewOutdated.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
    });
    factRepo.recordFact({
      businessId: alpha.id,
      key: 'website_classification',
      value: 'WEBSITE_POSSIBLY_OUTDATED',
      evidenceIds: [evAlphaHttp.id, evNewOutdated.id],
      confirmedBy: 'human',
      sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
    });

    await executeOpportunityMatchJob(db, { categories }, { businessId: alpha.id, campaignId }, controller.signal);
    const resScore2 = await executeScoringRunJob(db, { categories }, { businessId: alpha.id, campaignId }, controller.signal);
    expect(resScore2.recalculatedCount).toBe(1);

    const scoreRepo = new ScoreRepository(db);
    const history = scoreRepo.listHistory(alpha.id, campaignId);
    expect(history).toHaveLength(2);
    expect(history[0]?.isCurrent).toBe(true);
    expect(history[0]?.displayedTotal).toBe(98); // 25 + 18 + 20 + 15 + 10 + 10
    expect(history[1]?.isCurrent).toBe(false);
    expect(history[1]?.displayedTotal).toBe(84);

    db.close();
  });

  it('supports deduplicated job enqueueing, non-retryable dead failure, and measures 100-business batch latency & memory', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);
    const { categories, service } = seedWorkspaceCatalog(db);

    const jobRepo = new JobRepository(db);
    const j1 = jobRepo.enqueueJob(
      'opportunity.match',
      { campaignId: 'C1' },
      { dedupeKey: 'opp:campaign:C1' },
    );
    const j2 = jobRepo.enqueueJob(
      'opportunity.match',
      { campaignId: 'C1' },
      { dedupeKey: 'opp:campaign:C1' },
    );
    expect(j2.id).toBe(j1.id);

    const leased = jobRepo.claimNextJob('w1', 10_000)!;
    expect(leased.id).toBe(j1.id);
    const deadJob = jobRepo.failJobNonRetryable(leased.id, 'w1', 'Invalid campaign reference');
    expect(deadJob?.status).toBe('dead');

    await expect(
      executeScoringRunJob(db, { categories }, { businessId: 'MISSING_BIZ' }, new AbortController().signal),
    ).rejects.toBeInstanceOf(NonRetryableJobError);

    // Performance benchmark: match + score 100 businesses in memory-bounded batches
    const campaignId = '01J0000000000000000CMP_PERF';
    db.prepare(
      `INSERT INTO campaign (id, name, config_json, status, created_at, updated_at)
       VALUES (?, 'Bench 100', ?, 'draft', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z')`,
    ).run(
      campaignId,
      JSON.stringify({
        locations: [{ country: 'India', state: 'State', city: 'BenchCity' }],
        categoryCodes: ['dental'],
        serviceCodes: [service.code],
        targetCount: 100,
        websiteFilter: 'all',
        minScore: 0,
        contactRequirement: 'any',
      }),
    );

    const businessRepo = new BusinessRepository(db);
    const batch = Array.from({ length: 100 }, (_, i) => ({
      sourceCode: 'osm_overpass' as const,
      sourceRef: `node/bench_${i}`,
      recordLicence: 'ODbL-1.0',
      displayName: `Bench Dental ${i}`,
      categoryCode: 'dental',
      lat: 11.0 + i * 0.0001,
      lon: 76.95 + i * 0.0001,
      address: { street: `Street ${i}`, postcode: '641001' },
      city: 'BenchCity',
      state: 'State',
      countryCode: 'IN',
      phoneRaw: `+91422240${String(1000 + i)}`,
      websiteRaw: null,
      emailRaw: null,
      notes: null,
      rawPayload: { tags: { name: `Bench Dental ${i}` } },
    }));
    businessRepo.ingestCandidatesBatch(batch, { campaignId, denylistDomains: DENYLIST });

    const rssBefore = process.memoryUsage().rss;
    const t0 = Date.now();
    await executeOpportunityMatchJob(db, { categories }, { campaignId }, new AbortController().signal);
    await executeScoringRunJob(db, { categories }, { campaignId }, new AbortController().signal);
    const elapsedMs = Date.now() - t0;
    const rssDeltaMB = (process.memoryUsage().rss - rssBefore) / (1024 * 1024);

    console.info(
      `[Phase4 Benchmark] 100 businesses match+score elapsed: ${elapsedMs} ms, RSS delta: ${rssDeltaMB.toFixed(2)} MB`,
    );
    expect(elapsedMs).toBeLessThan(5000);

    db.close();
  });
});
