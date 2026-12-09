import { describe, expect, it } from 'vitest';
import { MockAgent } from 'undici';
import { NO_WEBSITE_DISPLAY_TEXT, parseDenylistDomains } from '../../src/core';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { QuotaRepository } from '../../src/db/repo/quota-repo';
import { ResearchBundleRepository } from '../../src/db/repo/research-bundle-repo';
import { GlobalRateGovernor } from '../../src/worker/governor';
import { MemoryGuard } from '../../src/worker/memory-guard';
import { executeCampaignWebsiteResearchJob } from '../../src/worker/jobs/website-research-job';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';
import { researchBusinessWebPresence } from '../../src/worker/webintel/research-pipeline';

const DENYLIST = parseDenylistDomains('facebook.com\njustdial.com\ninstagram.com');

function makeStubDns(): DnsAndTlsAdapter {
  return {
    async resolvePublicIps() {
      return { ok: true, addresses: [{ address: '93.184.216.34', family: 4 }] };
    },
    async inspectDomainDns() {
      return {
        checked: true,
        hasAddressRecords: true,
        aRecords: ['93.184.216.34'],
        aaaaRecords: [],
        mxHosts: ['mail.tiruppurapparel.in'],
        hasValidMx: true,
        hasNullMx: false,
      };
    },
    async inspectTls(hostname) {
      return {
        checked: true,
        valid: true,
        subjectCn: hostname,
        subjectAltNames: [hostname],
      };
    },
  };
}

describe('Phase 3 end-to-end worker research pipeline', () => {
  it('persists evidence, website score, published contacts, facts, and campaign stages', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    const campaignId = '01J0000000000000000CMP0001';
    db.prepare(
      `INSERT INTO campaign (id, name, config_json, status, created_at, updated_at)
       VALUES (?, 'Tiruppur Test Research', ?, 'draft', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z')`,
    ).run(
      campaignId,
      JSON.stringify({
        locations: [{ country: 'IN', state: 'Tamil Nadu', city: 'Tiruppur' }],
        categoryCodes: ['textile'],
        serviceCodes: ['website_redesign'],
        targetCount: 50,
        websiteFilter: 'all',
        minScore: 40,
        contactRequirement: 'any',
      }),
    );

    const businessRepo = new BusinessRepository(db);
    businessRepo.ingestCandidatesBatch(
      [
        {
          sourceCode: 'osm_overpass',
          sourceRef: 'node/9001',
          recordLicence: 'ODbL-1.0',
          displayName: 'Tiruppur Apparel Studio',
          categoryCode: 'textile',
          lat: null,
          lon: null,
          countryCode: 'IN',
          city: 'Tiruppur',
          state: 'Tamil Nadu',
          address: { street: 'Avinashi Road', postcode: '641602' },
          phoneRaw: '+91 421 2233445',
          websiteRaw: 'https://tiruppurapparel.in',
          emailRaw: 'info@tiruppurapparel.in',
          notes: null,
          rawPayload: {
            tags: {
              name: 'Tiruppur Apparel Studio',
              website: 'https://tiruppurapparel.in',
              'contact:email': 'info@tiruppurapparel.in',
              phone: '+91 421 2233445',
            },
          },
        },
        {
          sourceCode: 'osm_overpass',
          sourceRef: 'node/9002',
          recordLicence: 'ODbL-1.0',
          displayName: 'Avinashi Tea Stall',
          categoryCode: 'restaurant',
          lat: null,
          lon: null,
          countryCode: 'IN',
          city: 'Tiruppur',
          state: 'Tamil Nadu',
          address: {},
          phoneRaw: '+91 98422 99887',
          websiteRaw: null,
          emailRaw: null,
          notes: null,
          rawPayload: { tags: { name: 'Avinashi Tea Stall', 'contact:facebook': 'https://facebook.com/avinashitea' } },
        },
        {
          sourceCode: 'osm_overpass',
          sourceRef: 'node/9003',
          recordLicence: 'ODbL-1.0',
          displayName: 'Flaky Loom Works',
          categoryCode: 'textile',
          lat: null,
          lon: null,
          countryCode: 'IN',
          city: 'Tiruppur',
          state: 'Tamil Nadu',
          address: {},
          phoneRaw: null,
          websiteRaw: 'https://flakyloom.in',
          emailRaw: null,
          notes: null,
          rawPayload: { tags: { name: 'Flaky Loom Works', website: 'https://flakyloom.in' } },
        },
      ],
      {
        campaignId,
        denylistDomains: DENYLIST,
        fallbackCountryCode: 'IN',
      },
    );

    const businesses = businessRepo.listBusinesses({ campaignId });
    const appBiz = businesses.find((b) => b.displayName === 'Tiruppur Apparel Studio')!;
    const teaBiz = businesses.find((b) => b.displayName === 'Avinashi Tea Stall')!;
    const flakyBiz = businesses.find((b) => b.displayName === 'Flaky Loom Works')!;

    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();

    const apparelPool = mockAgent.get('https://tiruppurapparel.in');
    apparelPool.intercept({ path: '/', method: 'HEAD' }).reply(200, '');
    apparelPool.intercept({ path: '/', method: 'GET' }).reply(
      200,
      `<html>
        <head>
          <meta name="viewport" content="width=device-width"/>
          <title>Tiruppur Apparel Studio | Knitwear Exporter</title>
        </head>
        <body>
          <p>Avinashi Road, Tiruppur 641602</p>
          <a href="tel:+914212233445">Call</a>
          <a href="mailto:export@tiruppurapparel.in">Export Sales</a>
        </body>
      </html>`,
    );

    const flakyPool = mockAgent.get('https://flakyloom.in');
    flakyPool.intercept({ path: '/', method: 'HEAD' }).reply(503, '');
    flakyPool.intercept({ path: '/', method: 'GET' }).reply(503, 'Service unavailable');

    const bundleRepo = new ResearchBundleRepository(db);
    const stubDns = makeStubDns();

    const r1 = await researchBusinessWebPresence(db, appBiz.id, {
      denylist: DENYLIST,
      dnsTlsAdapter: stubDns,
      sharedDispatcher: mockAgent,
      nowIso: '2026-11-26T08:00:00.000Z',
    });
    expect(r1.overallClassification).toBe('CONFIRMED_OFFICIAL_WEBSITE');

    const bundle1 = bundleRepo.getBusinessResearchBundle(appBiz.id, DENYLIST)!;
    expect(bundle1.websites[0]?.ownershipScore).toBe(100);
    const exportEmail = bundle1.contacts.find((c) => c.valueNorm === 'export@tiruppurapparel.in');
    expect(exportEmail?.verificationLevel).toBe('published_on_official_site');
    expect(exportEmail?.sourceEvidenceId).toBeTruthy();

    // No website business
    const r2 = await researchBusinessWebPresence(db, teaBiz.id, {
      denylist: DENYLIST,
      dnsTlsAdapter: stubDns,
      sharedDispatcher: mockAgent,
      nowIso: '2026-11-26T08:00:00.000Z',
    });
    expect(r2.overallClassification).toBe('NO_WEBSITE_FOUND');
    const bundle2 = bundleRepo.getBusinessResearchBundle(teaBiz.id, DENYLIST)!;
    expect(bundle2.displayStatusText).toBe(NO_WEBSITE_DISPLAY_TEXT);
    expect(bundle2.contacts.some((c) => c.type === 'social')).toBe(true);

    // Flaky site: attempt 1 at 08:00 -> INSUFFICIENT_EVIDENCE
    const flakyAttempt1 = await researchBusinessWebPresence(db, flakyBiz.id, {
      denylist: DENYLIST,
      dnsTlsAdapter: stubDns,
      sharedDispatcher: mockAgent,
      nowIso: '2026-11-26T08:00:00.000Z',
    });
    expect(flakyAttempt1.overallClassification).toBe('INSUFFICIENT_EVIDENCE');

    // Attempt 2 at 14:30 (>= 6 hours later) -> WEBSITE_INACCESSIBLE
    flakyPool.intercept({ path: '/', method: 'HEAD' }).reply(503, '');
    flakyPool.intercept({ path: '/', method: 'GET' }).reply(503, 'Still down');

    const flakyAttempt2 = await researchBusinessWebPresence(db, flakyBiz.id, {
      denylist: DENYLIST,
      dnsTlsAdapter: stubDns,
      sharedDispatcher: mockAgent,
      nowIso: '2026-11-26T14:30:00.000Z',
    });
    expect(flakyAttempt2.overallClassification).toBe('WEBSITE_INACCESSIBLE');

    // Campaign batch job updates campaign_business stages
    const quotaRepo = new QuotaRepository(db);
    const governor = new GlobalRateGovernor({
      quotaRepo,
      sleepMs: async () => undefined,
    });
    const memoryGuard = new MemoryGuard({
      pauseBelowMB: 0,
      resumeAboveMB: 0,
    });

    const batchRes = await executeCampaignWebsiteResearchJob(
      db,
      { denylist: DENYLIST, governor, memoryGuard },
      {
        campaignId,
        recheckStaleOnly: true,
        enableCandidateProbe: false,
        enableCtLookup: false,
        limit: 50,
      },
      new AbortController().signal,
    );
    expect(batchRes.total).toBe(0); // Because none were due or >30d stale yet

    // Mock additional responses for full campaign batch run
    apparelPool.intercept({ path: '/', method: 'HEAD' }).reply(200, '');
    apparelPool.intercept({ path: '/', method: 'GET' }).reply(
      200,
      `<html>
        <head>
          <meta name="viewport" content="width=device-width"/>
          <title>Tiruppur Apparel Studio | Knitwear Exporter</title>
        </head>
        <body>
          <p>Avinashi Road, Tiruppur 641602</p>
          <a href="tel:+914212233445">Call</a>
          <a href="mailto:export@tiruppurapparel.in">Export Sales</a>
        </body>
      </html>`,
    );
    flakyPool.intercept({ path: '/', method: 'HEAD' }).reply(503, '');
    flakyPool.intercept({ path: '/', method: 'GET' }).reply(503, 'Still down');

    const fullBatchRes = await executeCampaignWebsiteResearchJob(
      db,
      {
        denylist: DENYLIST,
        governor,
        memoryGuard,
        dnsTlsAdapter: stubDns,
        sharedDispatcher: mockAgent,
      },
      {
        campaignId,
        recheckStaleOnly: false,
        enableCandidateProbe: false,
        enableCtLookup: false,
        limit: 50,
      },
      new AbortController().signal,
    );
    expect(fullBatchRes.processed).toBe(3);

    const stageRow = db
      .prepare<[string, string], { stage: string }>(
        'SELECT stage FROM campaign_business WHERE campaign_id = ? AND business_id = ?',
      )
      .get(campaignId, appBiz.id);
    expect(stageRow?.stage).toBe('researched');

    await mockAgent.close();
    db.close();
  });
});
