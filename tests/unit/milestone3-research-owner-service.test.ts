import { MockAgent } from 'undici';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDefaultPlaybookForCustomCategory,
  parseDenylistDomains,
} from '../../src/core';
import { evaluateBusinessOpportunities } from '../../src/core/opportunity/engine';
import {
  extractPeopleAndRolesFromHtml,
  isPlausiblePersonName,
} from '../../src/core/webintel/person-role-extractor';
import { isHighValueSubpagePath } from '../../src/core/webintel/url';
import { openDatabase, type SqliteDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { CampaignRepository } from '../../src/db/repo/campaign-repo';
import { CategoryRepository } from '../../src/db/repo/category-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import { FactRepository } from '../../src/db/repo/fact-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { ScoreRepository } from '../../src/db/repo/score-repo';
import { ServiceOpportunityRepository } from '../../src/db/repo/service-opportunity-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import {
  executeOpportunityMatchJob,
  executeScoringRunJob,
} from '../../src/worker/jobs/opportunity-scoring-job';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';
import { researchBusinessWebPresence } from '../../src/worker/webintel/research-pipeline';

const DENYLIST = parseDenylistDomains('facebook.com\ninstagram.com\njustdial.com\n');

const openDbs: SqliteDatabase[] = [];

function createDb(): SqliteDatabase {
  const db = openDatabase({ dbPath: ':memory:' });
  runMigrations(db);
  openDbs.push(db);
  return db;
}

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
        mxHosts: ['mx.kovaiwood.in'],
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
        issuer: "Let's Encrypt",
      };
    },
  };
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe('Milestone 3: Owner/Role Extraction, Attribution & Service-Agnostic Opportunity Matrix', () => {
  it('detects /team, /leadership, and /founders paths safely without guessing names or emails', () => {
    expect(isHighValueSubpagePath('/team')).toBe(true);
    expect(isHighValueSubpagePath('/leadership/')).toBe(true);
    expect(isHighValueSubpagePath('/founders.html')).toBe(true);
    expect(isHighValueSubpagePath('/blog/2026-sale')).toBe(false);

    expect(isPlausiblePersonName('Ramesh Kumar')).toBe(true);
    expect(isPlausiblePersonName('Privacy Policy')).toBe(false);
    expect(isPlausiblePersonName('Menu Contact')).toBe(false);

    const html = `
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Organization",
              "name": "Kovai Wood Studio",
              "founder": {
                "@type": "Person",
                "name": "Karthik Subramanian",
                "jobTitle": "Founder & Managing Director",
                "email": "karthik@kovaiwood.in"
              }
            }
          </script>
        </head>
        <body>
          <div class="team-card">
            <h3>Meena Rajan — Sales Director</h3>
            <a href="mailto:meena@kovaiwood.in">Email Meena</a>
            <a href="tel:+919842212345">Call</a>
          </div>
          <div class="team-card">
            <p>Owner: Prakash Menon</p>
            <span>Tiruppur Showroom</span>
          </div>
          <p>Contact Menu: Online Services</p>
        </body>
      </html>
    `;

    const signals = extractPeopleAndRolesFromHtml(html, 'https://kovaiwood.in/team');
    expect(signals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          personName: 'Karthik Subramanian',
          roleDesignation: 'Founder & Managing Director',
          email: 'karthik@kovaiwood.in',
          sourceUrl: 'https://kovaiwood.in/team',
        }),
        expect.objectContaining({
          personName: 'Meena Rajan',
          roleDesignation: 'Sales Director',
          email: 'meena@kovaiwood.in',
          phone: '+919842212345',
        }),
        expect.objectContaining({
          personName: 'Prakash Menon',
          roleDesignation: 'Owner',
          email: null, // Never guesses prakash@kovaiwood.in!
        }),
      ]),
    );
    expect(signals.some((s) => s.personName?.includes('Services'))).toBe(false);
  });

  it('persists owner/role provenance in contact_point and drives service-agnostic custom category opportunities', async () => {
    const db = createDb();
    const serviceRepo = new ServiceRepository(db);
    const catRepo = new CategoryRepository(db);
    const playbookRepo = new PlaybookRepository(db);
    const campaignRepo = new CampaignRepository(db);
    const businessRepo = new BusinessRepository(db);
    const contactRepo = new ContactPointRepository(db);
    const factRepo = new FactRepository(db);
    const serviceOppRepo = new ServiceOpportunityRepository(db);
    const scoreRepo = new ScoreRepository(db);

    serviceRepo.quickAddPresets([
      'business_website',
      'website_redesign',
      'booking_system',
      'ecommerce_setup',
      'lead_gen_enquiries',
      'automation_ai',
    ]);
    const services = serviceRepo.list();
    const furniture = catRepo.findOrCreateCustomNiche('furniture stores');
    playbookRepo.seedDefaultsIfMissing([
      buildDefaultPlaybookForCustomCategory({
        categoryCode: furniture.code,
        categoryName: furniture.name,
      }),
    ]);

    const categories = catRepo.listAll().map((c) => ({
      code: c.code,
      name: c.name,
      description: c.description,
      active: c.active,
      osmTags: c.osmTags,
    }));
    const playbooks = playbookRepo.list(categories, services);

    const campaign = campaignRepo.create(
      {
        name: 'Custom Furniture Service Matching',
        pipelineMode: 'full_pipeline',
        goalQualifiedCount: 5,
        config: {
          locations: [{ country: 'IN', state: 'Tamil Nadu', city: 'Tiruppur' }],
          categoryCodes: [furniture.code],
          serviceCodes: ['website_redesign', 'booking_system', 'ecommerce_setup', 'lead_gen_enquiries'],
          targetCount: 5,
          websiteFilter: 'all',
          minScore: 0,
          contactRequirement: 'any',
        },
      },
      categories,
      playbooks,
      services,
    );

    businessRepo.ingestCandidatesBatch(
      [
        {
          sourceCode: 'url_list',
          sourceRef: 'url_list:1:kovaiwood.in',
          recordLicence: 'user_provided',
          displayName: 'Kovai Wood Furnitures',
          categoryCode: furniture.code,
          lat: 11.1085,
          lon: 77.3411,
          address: { locality: 'Tiruppur', region: 'Tamil Nadu', countryCode: 'IN' },
          city: 'Tiruppur',
          state: 'Tamil Nadu',
          countryCode: 'IN',
          phoneRaw: '+91 421 2200100',
          websiteRaw: 'https://kovaiwood.in',
          emailRaw: null,
          notes: null,
          rawPayload: { name: 'Kovai Wood Furnitures' },
        },
      ],
      { campaignId: campaign.id, denylistDomains: DENYLIST, fallbackCountryCode: 'IN' },
    );

    const biz = businessRepo.listBusinesses({ campaignId: campaign.id })[0]!;

    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    const pool = mockAgent.get('https://kovaiwood.in');
    pool.intercept({ path: '/', method: 'HEAD' }).reply(200, '');
    pool.intercept({ path: '/', method: 'GET' }).reply(
      200,
      `<html>
        <head>
          <meta name="viewport" content="width=device-width"/>
          <title>Kovai Wood Furnitures | Tiruppur</title>
        </head>
        <body>
          <h1>Kovai Wood Furnitures</h1>
          <p>Handcrafted teak wood furniture in Tiruppur. Phone +91 421 2200100.</p>
          <a href="/team">Meet Our Team</a>
          <p>Copyright 2026 Kovai Wood</p>
        </body>
      </html>`,
      { headers: { 'content-type': 'text/html' } },
    );
    pool.intercept({ path: '/robots.txt', method: 'GET' }).reply(200, 'User-agent: *\nAllow: /\n');
    pool.intercept({ path: '/team', method: 'GET' }).reply(
      200,
      `<html>
        <body>
          <div class="leader">
            <h2>Senthil Kumar — Founder</h2>
            <a href="mailto:senthil@kovaiwood.in">Email Founder</a>
          </div>
        </body>
      </html>`,
      { headers: { 'content-type': 'text/html' } },
    );

    await researchBusinessWebPresence(db, biz.id, {
      denylist: DENYLIST,
      dnsTlsAdapter: makeStubDns(),
      sharedDispatcher: mockAgent,
    });

    const contacts = contactRepo.listByBusiness(biz.id);
    const founderEmail = contacts.find((c) => c.valueNorm === 'senthil@kovaiwood.in');
    expect(founderEmail).toBeDefined();
    expect(founderEmail?.personName).toBe('Senthil Kumar');
    expect(founderEmail?.roleDesignation).toBe('Founder');
    expect(founderEmail?.sourceUrl).toContain('kovaiwood.in');
    expect(founderEmail?.collectedAt).toBeTruthy();

    const facts = factRepo.listByBusiness(biz.id);
    expect(facts.some((f) => f.key === 'decision_maker_identified')).toBe(true);
    expect(facts.some((f) => f.key === 'has_whatsapp_widget')).toBe(true);

    const serviceRules = serviceOppRepo.listActive();
    expect(serviceRules.length).toBeGreaterThanOrEqual(7);

    const matchRes = await executeOpportunityMatchJob(
      db,
      { categories },
      { campaignId: campaign.id, businessId: biz.id },
      new AbortController().signal,
    );
    expect(matchRes.updatedBusinesses).toBe(1);

    const scoreRes = await executeScoringRunJob(
      db,
      { categories },
      { campaignId: campaign.id, businessId: biz.id },
      new AbortController().signal,
    );
    expect(scoreRes.recalculatedCount).toBe(1);

    const score = scoreRepo.getCurrentScore(biz.id, campaign.id);
    expect(score).not.toBeNull();
    // Service fit should match service-linked opportunities even with multi-service campaign on custom category
    const serviceFitComp = score!.components.find((c) => c.key === 'service_fit');
    expect(serviceFitComp?.normalizedValue).toBeGreaterThan(0);

    // Direct engine check confirms serviceCode: null rules bind cleanly even when 2+ services selected
    const customPb = playbooks.find((p) => p.categoryCode === furniture.code)!;
    const directEval = evaluateBusinessOpportunities({
      business: {
        businessId: biz.id,
        displayName: biz.displayName,
        categoryCode: furniture.code,
        city: 'Tiruppur',
        state: 'Tamil Nadu',
        countryCode: 'IN',
        addressJson: '{}',
        websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
        usableContactCount: 2,
        hasOfficialWebsiteVerified: true,
      },
      playbook: customPb,
      activeServices: services,
      campaignServiceCodes: ['website_redesign', 'booking_system', 'ecommerce_setup'],
      serviceOpportunityRules: serviceRules,
      activeFacts: facts.map((f) => ({
        id: f.id,
        key: f.key,
        valueJson: f.valueJson,
        status: f.status,
        evidenceIds: JSON.parse(f.evidenceIdsJson) as string[],
        confirmedBy: f.confirmedBy,
        sourceRank: f.sourceRank,
        hasConflict: f.hasConflict,
        createdAt: f.createdAt,
      })),
      evidence: [],
    });
    expect(directEval.opportunities.some((o) => o.serviceId !== null)).toBe(true);
    expect(directEval.opportunities.some((o) => o.serviceCode === 'booking_system' || o.serviceCode === 'ecommerce_setup')).toBe(true);

    await mockAgent.close();
  });
});
