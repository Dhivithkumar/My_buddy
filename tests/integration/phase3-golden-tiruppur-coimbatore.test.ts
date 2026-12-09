import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MockAgent } from 'undici';
import { parseDenylistDomains, type WebsiteClassification } from '../../src/core';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { ResearchBundleRepository } from '../../src/db/repo/research-bundle-repo';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';
import { researchBusinessWebPresence } from '../../src/worker/webintel/research-pipeline';

interface GoldenCase {
  id: string;
  labelType: string;
  displayName: string;
  categoryCode: string;
  city: string;
  countryCode: string;
  address: { street: string; postalCode: string };
  phoneRaw: string;
  websiteRaw: string | null;
  rawTags: Record<string, unknown>;
  sourceCode: 'osm_overpass' | 'csv_import';
  httpScenario: {
    status: number;
    url: string;
    https: boolean;
    tlsValid: boolean;
    html: string;
    hasMx: boolean;
    twoAttempt6h?: boolean;
  } | null;
  expectedClassification: WebsiteClassification;
  expectedVerifiedEmails: string[];
}

interface GoldenFixtureFile {
  datasetVersion: string;
  datasetOrigin: string;
  region: string;
  sampleSize: number;
  cases: GoldenCase[];
}

describe('Phase 3 golden dataset accuracy benchmark (Tiruppur & Coimbatore)', () => {
  it('achieves >= 0.95 precision on CONFIRMED_OFFICIAL_WEBSITE and NO_WEBSITE_FOUND across 100 fixture cases', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'data/fixtures/golden-tiruppur-coimbatore.json',
    );
    const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as GoldenFixtureFile;
    expect(fixture.cases).toHaveLength(100);
    expect(fixture.datasetOrigin).toBe('recorded_benchmark_fixtures');

    const denylistText = fs.readFileSync(
      path.resolve(process.cwd(), 'data/denylist-domains.txt'),
      'utf8',
    );
    const denylist = parseDenylistDomains(denylistText);

    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);
    const businessRepo = new BusinessRepository(db);
    const bundleRepo = new ResearchBundleRepository(db);

    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();

    const scenarioByDomain = new Map<string, NonNullable<GoldenCase['httpScenario']>>();

    for (const c of fixture.cases) {
      if (c.httpScenario) {
        const parsed = new URL(c.httpScenario.url);
        const origin = parsed.origin;
        scenarioByDomain.set(parsed.hostname.toLowerCase(), c.httpScenario);
        const pool = mockAgent.get(origin);
        const times = c.httpScenario.twoAttempt6h ? 2 : 1;
        for (let t = 0; t < times; t++) {
          pool.intercept({ path: '/', method: 'HEAD' }).reply(c.httpScenario.status, '');
          pool
            .intercept({ path: '/', method: 'GET' })
            .reply(c.httpScenario.status, c.httpScenario.html, {
              headers: { 'content-type': 'text/html' },
            });
        }
      }
    }

    const stubDns: DnsAndTlsAdapter = {
      async resolvePublicIps() {
        return { ok: true, addresses: [{ address: '93.184.216.34', family: 4 }] };
      },
      async inspectDomainDns(hostname) {
        const sc = scenarioByDomain.get(hostname.toLowerCase());
        return {
          checked: true,
          hasAddressRecords: true,
          aRecords: ['93.184.216.34'],
          aaaaRecords: [],
          mxHosts: sc?.hasMx === false ? [] : [`mail.${hostname}`],
          hasValidMx: sc?.hasMx !== false,
          hasNullMx: false,
        };
      },
      async inspectTls(hostname) {
        const sc = scenarioByDomain.get(hostname.toLowerCase());
        return {
          checked: true,
          valid: sc?.tlsValid ?? true,
          authorizedError: sc?.tlsValid === false ? 'Invalid cert' : null,
          subjectCn: hostname,
          subjectAltNames: [hostname],
        };
      },
    };

    let confirmedPred = 0;
    let confirmedTp = 0;
    let noWebsitePred = 0;
    let noWebsiteTp = 0;
    let totalExactMatches = 0;
    let unverifiedEmailErrors = 0;

    for (const c of fixture.cases) {
      businessRepo.ingestCandidatesBatch(
        [
          {
            sourceCode: c.sourceCode,
            sourceRef: c.id,
            recordLicence: c.sourceCode === 'osm_overpass' ? 'ODbL-1.0' : 'user_provided',
            displayName: c.displayName,
            categoryCode: c.categoryCode,
            lat: null,
            lon: null,
            address: { street: c.address.street, postcode: c.address.postalCode },
            city: c.city,
            state: 'Tamil Nadu',
            countryCode: c.countryCode,
            phoneRaw: c.phoneRaw,
            websiteRaw: c.websiteRaw,
            emailRaw: typeof c.rawTags.email === 'string' ? c.rawTags.email : null,
            notes: null,
            rawPayload: c.sourceCode === 'osm_overpass' ? { tags: c.rawTags } : c.rawTags,
          },
        ],
        {
          campaignId: null,
          denylistDomains: denylist,
          fallbackCountryCode: 'IN',
        },
      );

      const createdRow = db
        .prepare<[string], { business_id: string }>(
          `SELECT bsl.business_id
           FROM business_source_link bsl
           JOIN raw_record rr ON rr.id = bsl.raw_record_id
           WHERE rr.source_ref = ?
           LIMIT 1`,
        )
        .get(c.id);
      const createdBiz = createdRow ? businessRepo.getById(createdRow.business_id)! : null!;
      expect(createdBiz).toBeTruthy();

      let result = await researchBusinessWebPresence(db, createdBiz.id, {
        denylist,
        dnsTlsAdapter: stubDns,
        sharedDispatcher: mockAgent,
        nowIso: '2026-11-26T06:00:00.000Z',
      });

      if (c.httpScenario?.twoAttempt6h) {
        result = await researchBusinessWebPresence(db, createdBiz.id, {
          denylist,
          dnsTlsAdapter: stubDns,
          sharedDispatcher: mockAgent,
          nowIso: '2026-11-26T12:30:00.000Z',
        });
      }

      const predicted = result.overallClassification;
      if (predicted === c.expectedClassification) {
        totalExactMatches += 1;
      }
      if (predicted === 'CONFIRMED_OFFICIAL_WEBSITE') {
        confirmedPred += 1;
        if (c.expectedClassification === 'CONFIRMED_OFFICIAL_WEBSITE') confirmedTp += 1;
      }
      if (predicted === 'NO_WEBSITE_FOUND') {
        noWebsitePred += 1;
        if (c.expectedClassification === 'NO_WEBSITE_FOUND') noWebsiteTp += 1;
      }

      const bundle = bundleRepo.getBusinessResearchBundle(createdBiz.id, denylist)!;
      const verifiedEmails = bundle.contacts
        .filter(
          (ct) =>
            ct.type === 'email' &&
            (ct.verificationLevel === 'published_on_official_site' ||
              ct.verificationLevel === 'human_confirmed'),
        )
        .map((ct) => ct.valueNorm);

      for (const email of verifiedEmails) {
        if (!c.expectedVerifiedEmails.includes(email)) {
          unverifiedEmailErrors += 1;
        }
      }
    }

    const confirmedPrecision = confirmedPred > 0 ? confirmedTp / confirmedPred : 0;
    const noWebsitePrecision = noWebsitePred > 0 ? noWebsiteTp / noWebsitePred : 0;

    expect(confirmedPrecision).toBeGreaterThanOrEqual(0.95);
    expect(noWebsitePrecision).toBeGreaterThanOrEqual(0.95);
    expect(totalExactMatches).toBeGreaterThanOrEqual(95);
    expect(unverifiedEmailErrors).toBe(0);

    await mockAgent.close();
    db.close();
  }, 15_000);
});
