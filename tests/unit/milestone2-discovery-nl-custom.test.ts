import { MockAgent } from 'undici';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDefaultPlaybookForCustomCategory,
  buildFoursquareParquetSql,
  buildOverpassQuery,
  buildOvertureParquetSql,
  buildWikidataBboxSparqlQuery,
  parseDenylistDomains,
  parseDirectUrlIntakeLines,
  parseNaturalLanguageSearchQuery,
  parseWikidataSparqlResponse,
} from '../../src/core';
import { CampaignConfigSchema } from '../../src/shared/schemas';
import { openDatabase, type SqliteDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { CampaignRepository } from '../../src/db/repo/campaign-repo';
import { CategoryRepository } from '../../src/db/repo/category-repo';
import { DiscoveryRepository } from '../../src/db/repo/discovery-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { SearchPresetRepository } from '../../src/db/repo/preset-repo';
import { QuotaRepository } from '../../src/db/repo/quota-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { GlobalRateGovernor } from '../../src/worker/governor';
import { executeDiscoveryJob } from '../../src/worker/jobs/discovery-job';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';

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

describe('Milestone 2: Custom Categories, NL Search, Wikidata, Direct URL Intake & Qualified Goals', () => {
  it('migrates 011 cleanly with built-in categories, wikidata/url_list sources, health rows & presets', () => {
    const db = createDb();
    const catRepo = new CategoryRepository(db);
    const categories = catRepo.listAll();
    expect(categories.map((c) => c.code)).toEqual(
      expect.arrayContaining(['dental', 'restaurant', 'real-estate', 'auto-workshop', 'textile-manufacturing']),
    );

    const health = catRepo.listSourceHealth();
    expect(health.map((h) => h.sourceCode)).toEqual(
      expect.arrayContaining(['osm_overpass', 'overture', 'foursquare_os', 'wikidata', 'csv_import', 'url_list']),
    );

    const presetRepo = new SearchPresetRepository(db);
    const saved = presetRepo.save({
      name: 'Tiruppur Furniture',
      promptText: 'Find 50 furniture stores in Tiruppur without a website',
      config: {
        locations: [{ country: 'IN', state: 'Tamil Nadu', city: 'Tiruppur' }],
        categoryCodes: ['dental'],
        serviceCodes: ['business_website'],
        targetCount: 50,
        websiteFilter: 'no_website_found',
        minScore: 0,
        contactRequirement: 'any',
      },
    });
    expect(presetRepo.list()).toHaveLength(1);
    expect(saved.name).toBe('Tiruppur Furniture');
  });

  it('creates custom category with default playbook and accepts it inside CampaignRepository', () => {
    const db = createDb();
    const catRepo = new CategoryRepository(db);
    const serviceRepo = new ServiceRepository(db);
    const playbookRepo = new PlaybookRepository(db);
    const campaignRepo = new CampaignRepository(db);

    const [svc] = serviceRepo.quickAddPresets(['business_website']);
    expect(svc?.code).toBe('business_website');

    const customCat = catRepo.findOrCreateCustomNiche('furniture stores');
    expect(customCat.code).toBe('furniture-stores');
    expect(customCat.source).toBe('custom');
    expect(customCat.osmTags).toContain('shop=furniture');

    const defaultPlaybook = buildDefaultPlaybookForCustomCategory({
      categoryCode: customCat.code,
      categoryName: customCat.name,
    });
    playbookRepo.seedDefaultsIfMissing([defaultPlaybook]);

    const services = serviceRepo.list();
    const categories = catRepo.listAll().map((c) => ({
      code: c.code,
      name: c.name,
      description: c.description,
      active: c.active,
      osmTags: c.osmTags,
    }));
    const playbooks = playbookRepo.list(categories, services);

    const createdCampaign = campaignRepo.create(
      {
        name: 'Furniture Stores in Tiruppur',
        searchPrompt: 'Find 100 furniture stores in Tiruppur that do not have a website',
        goalQualifiedCount: 100,
        pipelineMode: 'full_pipeline',
        config: {
          locations: [{ country: 'IN', state: 'Tamil Nadu', city: 'Tiruppur' }],
          categoryCodes: [customCat.code],
          serviceCodes: ['business_website'],
          targetCount: 100,
          websiteFilter: 'no_website_found',
          minScore: 0,
          contactRequirement: 'any',
        },
      },
      categories,
      playbooks,
      services,
    );

    expect(createdCampaign.pipelineMode).toBe('full_pipeline');
    expect(createdCampaign.goalQualifiedCount).toBe(100);
    expect(createdCampaign.config.categoryCodes).toEqual(['furniture-stores']);
  });

  it('parses natural-language queries for both custom niches and built-in industries', () => {
    const furniture = parseNaturalLanguageSearchQuery(
      'Find 100 furniture stores in Tiruppur that do not have a website',
      ['business_website', 'website_redesign'],
    );
    expect(furniture.targetCount).toBe(100);
    expect(furniture.resolvedCategory.code).toBe('furniture-stores');
    expect(furniture.city).toBe('Tiruppur');
    expect(furniture.country).toBe('IN');
    expect(furniture.websiteFilter).toBe('no_website_found');
    expect(furniture.isBuiltInCategory).toBe(false);

    const restaurants = parseNaturalLanguageSearchQuery(
      'Find 50 restaurants in Coimbatore with outdated websites and emails',
      ['business_website', 'website_redesign'],
    );
    expect(restaurants.targetCount).toBe(50);
    expect(restaurants.resolvedCategory.code).toBe('restaurant');
    expect(restaurants.city).toBe('Coimbatore');
    expect(restaurants.websiteFilter).toBe('possibly_outdated');
    expect(restaurants.contactRequirement).toBe('email');
    expect(restaurants.requestedServiceCodes).toContain('website_redesign');
  });

  it('parses pasted website URLs & pipe-delimited business rows and ingests into SQLite', () => {
    const db = createDb();
    const businessRepo = new BusinessRepository(db);

    const evalRes = parseDirectUrlIntakeLines(
      `# comment\nhttps://kovaiwood.in\nMurugan Furnitures | https://muruganfurniture.com | +91 9842211223 | info@muruganfurniture.com\nnot a valid ::: url`,
      { categoryCode: 'furniture-stores', city: 'Tiruppur', state: 'Tamil Nadu', countryCode: 'IN' },
    );

    expect(evalRes.validCandidates).toHaveLength(2);
    expect(evalRes.lineErrors).toHaveLength(1);

    const stats = businessRepo.ingestCandidatesBatch(evalRes.validCandidates, {
      campaignId: null,
      denylistDomains: DENYLIST,
      fallbackCountryCode: 'IN',
    });
    expect(stats.created).toBe(2);
    const listed = businessRepo.listBusinesses({ sourceCode: 'url_list' });
    expect(listed).toHaveLength(2);
  });

  it('builds & parses Wikidata SPARQL queries and custom-category Parquet SQL cleanly', () => {
    const sparql = buildWikidataBboxSparqlQuery({
      bbox: { minLon: 77.2, minLat: 11.0, maxLon: 77.5, maxLat: 11.2 },
      keywords: ['furniture retailer', 'sofa'],
      limit: 25,
    });
    expect(sparql).toContain('wikibase:box');
    expect(sparql).toContain('LIMIT 25');

    const candidates = parseWikidataSparqlResponse(
      {
        results: {
          bindings: [
            {
              item: { value: 'http://www.wikidata.org/entity/Q12345' },
              itemLabel: { value: 'Kovai Heritage Furniture' },
              website: { value: 'https://kovaiheritage.in' },
              phone: { value: '+91 421 2233445' },
              coord: { value: 'Point(77.3411 11.1085)' },
              desc: { value: 'furniture retailer in Tiruppur' },
            },
          ],
        },
      },
      { categoryCode: 'furniture-stores', city: 'Tiruppur', state: 'Tamil Nadu', countryCode: 'IN' },
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.sourceCode).toBe('wikidata');
    expect(candidates[0]?.sourceRef).toBe('Q12345');

    const ovt = buildOvertureParquetSql('overture.parquet', {
      hasTaxonomy: true,
      hasBasicCategory: true,
      hasLegacyCategories: false,
      hasEmails: true,
      hasSocials: true,
      hasOperatingStatus: true,
      hasSources: true,
      hasBbox: true,
    }, {
      categoryCodes: ['furniture-stores'],
      customCategoryTerms: { 'furniture-stores': ['furniture_store', 'mattress_store'] },
      limit: 50,
      offset: 50,
    });
    expect(ovt.params).toContain('%furniture_store%');
    expect(ovt.sql).toContain('OFFSET');

    const fsq = buildFoursquareParquetSql('fsq.parquet', {
      categoryCodes: ['furniture-stores'],
      customCategoryTerms: { 'furniture-stores': ['furniture', 'mattress'] },
      limit: 50,
      offset: 100,
    });
    expect(fsq.params).toContain('%furniture%');
    expect(fsq.sql).toContain('OFFSET');
  });

  it('loops full_pipeline batches until requested qualified no-website count is matched', async () => {
    const db = createDb();
    const catRepo = new CategoryRepository(db);
    const serviceRepo = new ServiceRepository(db);
    const playbookRepo = new PlaybookRepository(db);
    const campaignRepo = new CampaignRepository(db);
    const discoveryRepo = new DiscoveryRepository(db);
    const quotaRepo = new QuotaRepository(db);

    quotaRepo.updateGovernorSettings({
      nominatimContactEmail: 'qa@mybuddy.local',
      nominatimMinIntervalMs: 1000,
      overpassMinIntervalMs: 5000,
      overpassEndpoint: 'https://overpass-api.de/api/interpreter',
      overpassFallbackEndpoint: '',
      requestTimeoutMs: 15000,
    });

    serviceRepo.quickAddPresets(['business_website']);
    const furniture = catRepo.findOrCreateCustomNiche('furniture stores');
    playbookRepo.seedDefaultsIfMissing([
      buildDefaultPlaybookForCustomCategory({ categoryCode: furniture.code, categoryName: furniture.name }),
    ]);

    const services = serviceRepo.list();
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
        name: '2 No-Website Furniture Leads in Tiruppur',
        searchPrompt: 'Find 2 furniture stores in Tiruppur without a website',
        goalQualifiedCount: 2,
        pipelineMode: 'full_pipeline',
        config: {
          locations: [{ country: 'IN', state: 'Tamil Nadu', city: 'Tiruppur' }],
          categoryCodes: [furniture.code],
          serviceCodes: ['business_website'],
          targetCount: 2,
          websiteFilter: 'no_website_found',
          minScore: 0,
          contactRequirement: 'any',
        },
      },
      categories,
      playbooks,
      services,
    );

    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent
      .get('https://kovaiwood.in')
      .intercept({ path: '/', method: 'GET' })
      .reply(
        200,
        '<html><head><title>Kovai Wood Furnitures</title></head><body><h1>Kovai Wood</h1><a href="/robots.txt"></a></body></html>',
        { headers: { 'content-type': 'text/html' } },
      );

    // 4 Overpass candidates: #1 has real website (should NOT qualify no_website_found),
    // #2 & #3 have NO website -> qualify (2/2 goal reached!), #4 stops from extra qualification checks!
    const overpassFixture = {
      elements: [
        {
          type: 'node',
          id: 9001,
          lat: 11.1085,
          lon: 77.3411,
          tags: {
            name: 'Kovai Wood Furnitures',
            shop: 'furniture',
            website: 'https://kovaiwood.in',
            phone: '+91 421 2200100',
          },
        },
        {
          type: 'node',
          id: 9002,
          lat: 11.1095,
          lon: 77.3421,
          tags: {
            name: 'Tiruppur Timber Mart',
            shop: 'furniture',
            phone: '+91 9842210001',
          },
        },
        {
          type: 'node',
          id: 9003,
          lat: 11.1105,
          lon: 77.3431,
          tags: {
            name: 'Kongu Classic Sofas',
            shop: 'furniture',
            phone: '+91 9842210002',
          },
        },
        {
          type: 'node',
          id: 9004,
          lat: 11.1115,
          lon: 77.3441,
          tags: {
            name: 'Extra Furniture Outlet',
            shop: 'furniture',
          },
        },
      ],
    };

    const nominatimFixture = [
      {
        place_id: 101,
        osm_type: 'relation',
        osm_id: 3001,
        display_name: 'Tiruppur, Tamil Nadu, India',
        boundingbox: ['11.0500', '11.1600', '77.2800', '77.4200'],
        address: { country_code: 'in', state: 'Tamil Nadu', city: 'Tiruppur' },
      },
    ];

    const fetchStub = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('nominatim')) {
        return new Response(JSON.stringify(nominatimFixture), { status: 200 });
      }
      if (s.includes('wikidata')) {
        return new Response(JSON.stringify({ results: { bindings: [] } }), { status: 200 });
      }
      return new Response(JSON.stringify(overpassFixture), { status: 200 });
    });

    const governor = new GlobalRateGovernor({
      quotaRepo,
      fetchImpl: fetchStub as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });

    const run = discoveryRepo.createRun(campaign.id, null);
    const finalRun = await executeDiscoveryJob(
      {
        db,
        governor,
        categories,
        denylistDomains: DENYLIST,
        dnsTlsAdapter: makeStubDns(),
        sharedDispatcher: mockAgent,
      },
      { campaignId: campaign.id, runId: run.id },
      new AbortController().signal,
    );

    expect(finalRun.state).toBe('completed');
    expect(finalRun.qualifiedMatchedCount).toBe(2);
    expect(finalRun.rawCheckedCount).toBeGreaterThanOrEqual(3);
    expect(finalRun.sourceCoverage.osm_overpass?.qualified).toBe(2);
  });

  it('supports businessName + city/country in CampaignConfigSchema, NL parser, Overpass, and Wikidata', () => {
    // 1. Schema allows empty categoryCodes when businessName is provided, and rejects empty both
    const validByName = CampaignConfigSchema.safeParse({
      locations: [{ country: 'FR', state: '', city: 'Paris' }],
      categoryCodes: [],
      businessName: '  Boulangerie Dupont  ',
      serviceCodes: ['business_website'],
      targetCount: 10,
      websiteFilter: 'all',
      minScore: 0,
      contactRequirement: 'any',
    });
    expect(validByName.success).toBe(true);
    if (validByName.success) {
      expect(validByName.data.businessName).toBe('Boulangerie Dupont');
    }

    const invalidEmpty = CampaignConfigSchema.safeParse({
      locations: [{ country: 'FR', state: '', city: 'Paris' }],
      categoryCodes: [],
      serviceCodes: ['business_website'],
      targetCount: 10,
      websiteFilter: 'all',
      minScore: 0,
      contactRequirement: 'any',
    });
    expect(invalidEmpty.success).toBe(false);

    // 2. NL parser: business name + city/country, Unicode, countMatch, industryMatch
    const acme = parseNaturalLanguageSearchQuery('Acme Plumbing in Austin US', ['business_website']);
    expect(acme.businessName).toBe('Acme Plumbing');
    expect(acme.city).toBe('Austin');
    expect(acme.country).toBe('US');

    const paris = parseNaturalLanguageSearchQuery('Boulangerie Dupont Paris France', ['business_website']);
    expect(paris.businessName).toBe('Boulangerie Dupont');
    expect(paris.city).toBe('Paris');
    expect(paris.country).toBe('FR');

    const zurich = parseNaturalLanguageSearchQuery('Café Müller in Zürich Switzerland', ['business_website']);
    expect(zurich.businessName).toBe('Café Müller');
    expect(zurich.city).toBe('Zürich');
    expect(zurich.country).toBe('CH');

    // Unknown foreign city should NOT force country = 'IN'
    const reykjavik = parseNaturalLanguageSearchQuery('Find 25 bakeries in Reykjavik', ['business_website']);
    expect(reykjavik.city).toBe('Reykjavik');
    expect(reykjavik.country).toBe('');
    expect(reykjavik.targetCount).toBe(25);

    // Street/postal numbers must not be mistaken for targetCount
    const streetPrompt = parseNaturalLanguageSearchQuery('123 Main Street Bakery in Austin', ['business_website']);
    expect(streetPrompt.targetCount).toBe(50);

    // Niche names with "in" or "with" must not truncate prematurely
    const walkIn = parseNaturalLanguageSearchQuery('Find 30 walk in clinics in Austin', ['business_website']);
    expect(walkIn.industryPhrase.toLowerCase()).toBe('walk in clinics');
    expect(walkIn.city).toBe('Austin');
    expect(walkIn.country).toBe('US');

    const salonsWithSpa = parseNaturalLanguageSearchQuery('Find 20 salons with spa in Toronto', ['business_website']);
    expect(salonsWithSpa.industryPhrase.toLowerCase()).toBe('salons with spa');
    expect(salonsWithSpa.city).toBe('Toronto');
    expect(salonsWithSpa.country).toBe('CA');

    // 3. Overpass query with businessName and empty osmTags
    const overpassByName = buildOverpassQuery(
      { osmRelationId: null, bbox: { minLat: 48.8, minLon: 2.2, maxLat: 48.9, maxLon: 2.4 } },
      [],
      { businessName: 'Café Müller (Test)' },
    );
    expect(overpassByName).toContain('["name"~"Café Müller \\(Test\\)",i]');
    expect(overpassByName).toContain('["brand"~"Café Müller \\(Test\\)",i]');

    // 4. Wikidata SPARQL preserves Unicode keywords and supports multilingual labels
    const wdQuery = buildWikidataBboxSparqlQuery({
      bbox: { minLat: 47.3, minLon: 8.4, maxLat: 47.4, maxLon: 8.6 },
      keywords: ['Café Müller', 'Zürich'],
    });
    expect(wdQuery).toContain('café müller|zürich');
    expect(wdQuery).toContain('[AUTO_LANGUAGE],mul,en');
  });
});
