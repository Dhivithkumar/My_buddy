import { describe, expect, it } from 'vitest';
import { MockAgent } from 'undici';
import { parseDenylistDomains } from '../../src/core';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { ContactPointRepository } from '../../src/db/repo/contact-repo';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';
import { researchBusinessWebPresence } from '../../src/worker/webintel/research-pipeline';
import {
  parseDuckDuckGoHtml,
  searchBusinessWebPresence,
} from '../../src/worker/webintel/web-search';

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
        mxHosts: ['mail.lakshmigroup.co.in'],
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

describe('Phase 2 web search discovery helper', () => {
  it('parses DuckDuckGo organic results, unwraps uddg redirects, filters denylisted URLs, and extracts snippet emails', () => {
    const html = `
      <div class="results">
        <div class="result results_links">
          <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.justdial.com%2FTiruppur%2FSri-Lakshmi">Sri Lakshmi Textiles - Justdial</a>
          <div class="result__snippet">Contact us at sales@lakshmigroup.co.in or icon@2x.png in Tiruppur.</div>
        </div>
        <div class="result results_links">
          <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Flakshmigroup.co.in%2F">Lakshmi Group Official | Sri Lakshmi Textiles</a>
          <div class="result__snippet">Leading exporter in Tiruppur. Call +91 421 2233445 or email info@lakshmigroup.co.in</div>
        </div>
        <div class="result result--ad">
          <a class="result__a" href="https://ad.example.com/">Sponsored Ad</a>
          <div class="result__snippet">ad@example.com</div>
        </div>
      </div>
    `;

    const parsed = parseDuckDuckGoHtml(html, {
      businessName: 'Sri Lakshmi Textiles',
      city: 'Tiruppur',
      primaryPhoneE164: '+914212233445',
      denylist: DENYLIST,
    });

    expect(parsed.blockedByBotCheck).toBe(false);
    expect(parsed.candidateUrls).toHaveLength(1);
    expect(parsed.candidateUrls[0]?.domain).toBe('lakshmigroup.co.in');
    expect(parsed.candidateUrls[0]?.isStrongCandidate).toBe(true);
    expect(parsed.candidateUrls[0]?.strongMatchReasons).toContain('phone_match');
    expect(parsed.candidateUrls[0]?.strongMatchReasons).toContain('city_match');
    expect(parsed.emails.map((e) => e.emailNorm)).toEqual([
      'sales@lakshmigroup.co.in',
      'info@lakshmigroup.co.in',
    ]);
  });

  it('returns empty results gracefully on HTTP 429, network errors, and CAPTCHA bot-check pages', async () => {
    const rateLimited = await searchBusinessWebPresence({
      businessName: 'Sri Lakshmi Textiles',
      city: 'Tiruppur',
      country: 'IN',
      denylist: DENYLIST,
      fetchImpl: (async () => new Response('Too Many Requests', { status: 429 })) as typeof fetch,
    });
    expect(rateLimited.candidateUrls).toEqual([]);
    expect(rateLimited.emails).toEqual([]);
    expect(rateLimited.blockedByBotCheck).toBe(true);

    const captchaPage = await searchBusinessWebPresence({
      businessName: 'Sri Lakshmi Textiles',
      city: 'Tiruppur',
      denylist: DENYLIST,
      fetchImpl: (async () =>
        new Response('<div class="anomaly-modal">Please complete the captcha</div>', {
          status: 200,
        })) as typeof fetch,
    });
    expect(captchaPage.candidateUrls).toEqual([]);
    expect(captchaPage.blockedByBotCheck).toBe(true);

    const networkError = await searchBusinessWebPresence({
      businessName: 'Sri Lakshmi Textiles',
      denylist: DENYLIST,
      fetchImpl: (async () => {
        throw new Error('ECONNRESET');
      }) as typeof fetch,
    });
    expect(networkError.candidateUrls).toEqual([]);
    expect(networkError.error).toContain('ECONNRESET');
  });

  it('persists search_snippet emails even without a website and avoids false NO_WEBSITE_FOUND on different-named WAF-blocked sites', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    try {
      const businessRepo = new BusinessRepository(db);
      const contactRepo = new ContactPointRepository(db);

      businessRepo.ingestCandidatesBatch(
        [
          {
            sourceCode: 'osm_overpass',
            sourceRef: 'node/9901',
            recordLicence: 'ODbL',
            displayName: 'Sri Lakshmi Textiles',
            categoryCode: 'textile',
            lat: 11.1085,
            lon: 77.3411,
            address: { locality: 'Tiruppur', countryCode: 'IN' },
            city: 'Tiruppur',
            state: 'Tamil Nadu',
            countryCode: 'IN',
            phoneRaw: '+91 421 2233445',
            websiteRaw: null,
            emailRaw: null,
            notes: null,
            rawPayload: { name: 'Sri Lakshmi Textiles' },
          },
        ],
        {
          campaignId: null,
          denylistDomains: DENYLIST,
        },
      );
      const biz = businessRepo.listBusinesses({ limit: 1 })[0];
      expect(biz).toBeDefined();
      const businessId = biz!.id;

      const mockAgent = new MockAgent();
      mockAgent.disableNetConnect();
      const pool = mockAgent.get('https://lakshmigroup.co.in');
      pool.intercept({ path: '/', method: 'GET' }).reply(403, 'Cloudflare WAF Forbidden');

      const ddgHtml = `
        <div class="results">
          <div class="result">
            <a class="result__a" href="https://www.justdial.com/Tiruppur/Sri-Lakshmi">Sri Lakshmi Textiles - Justdial</a>
            <div class="result__snippet">Email: desk@lakshmigroup.co.in</div>
          </div>
          <div class="result">
            <a class="result__a" href="https://lakshmigroup.co.in/">Lakshmi Group - Sri Lakshmi Textiles</a>
            <div class="result__snippet">Tiruppur exporter. Phone +91 421 2233445</div>
          </div>
        </div>
      `;

      const result = await researchBusinessWebPresence(db, businessId, {
        denylist: DENYLIST,
        dnsTlsAdapter: makeStubDns(),
        sharedDispatcher: mockAgent,
        enableWebSearch: true,
        webSearchFetchImpl: (async () =>
          new Response(ddgHtml, { status: 200 })) as typeof fetch,
        nowIso: '2026-11-26T10:00:00.000Z',
      });

      // Must NOT collapse a strong different-named candidate behind a 403 WAF into NO_WEBSITE_FOUND
      expect(result.overallClassification).toBe('INSUFFICIENT_EVIDENCE');
      expect(result.websitesChecked).toBe(1);

      const contacts = contactRepo.listByBusiness(businessId);
      const snippetEmail = contacts.find((c) => c.valueNorm === 'desk@lakshmigroup.co.in');
      expect(snippetEmail).toBeDefined();
      expect(snippetEmail?.verificationLevel).toBe('mx_present');

      await mockAgent.close();
    } finally {
      db.close();
    }
  });

  it('does not let unrelated non-strong web_search URLs (score < 25) block NO_WEBSITE_FOUND', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    try {
      const businessRepo = new BusinessRepository(db);
      businessRepo.ingestCandidatesBatch(
        [
          {
            sourceCode: 'manual',
            sourceRef: 'manual_search:test-no-site',
            recordLicence: null,
            displayName: 'Kovai Handloom House',
            categoryCode: 'business-name',
            lat: null,
            lon: null,
            address: { locality: 'Tiruppur', countryCode: 'IN' },
            city: 'Tiruppur',
            state: 'Tamil Nadu',
            countryCode: 'IN',
            phoneRaw: null,
            websiteRaw: null,
            emailRaw: null,
            notes: 'manual_search',
            rawPayload: { sourceName: 'manual_search' },
          },
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );

      const biz = businessRepo.listBusinesses({ limit: 1 })[0]!;
      const mockAgent = new MockAgent();
      mockAgent.disableNetConnect();
      const pool = mockAgent.get('https://unrelated-blog.example.com');
      pool
        .intercept({ path: '/', method: 'GET' })
        .reply(200, '<html><head><title>Random News</title></head><body>Hello world</body></html>', {
          headers: { 'content-type': 'text/html' },
        });
      pool.intercept({ path: '/robots.txt', method: 'GET' }).reply(404, '');

      const ddgHtml = `
        <div class="results">
          <div class="result">
            <a class="result__a" href="https://unrelated-blog.example.com/">Random Textile News Article</a>
            <div class="result__snippet">General industry news without business match.</div>
          </div>
        </div>
      `;

      const result = await researchBusinessWebPresence(db, biz.id, {
        denylist: DENYLIST,
        dnsTlsAdapter: makeStubDns(),
        sharedDispatcher: mockAgent,
        enableWebSearch: true,
        webSearchFetchImpl: (async () =>
          new Response(ddgHtml, { status: 200 })) as typeof fetch,
        nowIso: '2026-11-26T10:00:00.000Z',
      });

      expect(result.websitesChecked).toBe(1);
      expect(result.overallClassification).toBe('NO_WEBSITE_FOUND');

      await mockAgent.close();
    } finally {
      db.close();
    }
  });

  it('supports optional aiDisambiguateWebsite and aiExtractSnippetEmails hooks cleanly', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);

    try {
      const businessRepo = new BusinessRepository(db);
      const contactRepo = new ContactPointRepository(db);
      businessRepo.ingestCandidatesBatch(
        [
          {
            sourceCode: 'manual',
            sourceRef: 'manual_search:test-ai-hooks',
            recordLicence: null,
            displayName: 'Sri Murugan Exports',
            categoryCode: 'textile-manufacturing',
            lat: null,
            lon: null,
            address: { locality: 'Tiruppur', countryCode: 'IN' },
            city: 'Tiruppur',
            state: 'Tamil Nadu',
            countryCode: 'IN',
            phoneRaw: null,
            websiteRaw: null,
            emailRaw: null,
            notes: 'manual_search',
            rawPayload: { sourceName: 'manual_search' },
          },
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );

      const biz = businessRepo.listBusinesses({ limit: 1 })[0]!;
      const mockAgent = new MockAgent();
      mockAgent.disableNetConnect();
      const pool = mockAgent.get('https://parentbrand.co.in');
      pool.intercept({ path: '/', method: 'GET' }).reply(403, 'WAF Forbidden');

      const ddgHtml = `
        <div class="results">
          <div class="result">
            <a class="result__a" href="https://parentbrand.co.in/">Parent Brand Group</a>
            <div class="result__snippet">Export division for Sri Murugan in Tiruppur. Reach trade@parentbrand.co.in</div>
          </div>
        </div>
      `;

      const result = await researchBusinessWebPresence(db, biz.id, {
        denylist: DENYLIST,
        dnsTlsAdapter: makeStubDns(),
        sharedDispatcher: mockAgent,
        enableWebSearch: true,
        webSearchFetchImpl: (async () =>
          new Response(ddgHtml, { status: 200 })) as typeof fetch,
        aiDisambiguateWebsite: async () => ({
          official_url: 'https://parentbrand.co.in/',
          confidence: 'high',
          reason: 'Parent brand operates Sri Murugan Exports',
          matched_brand_alias: 'Parent Brand Group',
        }),
        aiExtractSnippetEmails: async () => ({
          emails: [
            {
              email: 'ai-found@parentbrand.co.in',
              source_url: 'https://parentbrand.co.in/',
              role_hint: 'sales',
            },
          ],
        }),
        nowIso: '2026-11-26T10:00:00.000Z',
      });

      expect(result.overallClassification).toBe('INSUFFICIENT_EVIDENCE');
      const contacts = contactRepo.listByBusiness(biz.id);
      expect(contacts.some((c) => c.valueNorm === 'ai-found@parentbrand.co.in')).toBe(true);

      await mockAgent.close();
    } finally {
      db.close();
    }
  });

  it('extracts external non-denylisted website URLs/domains and emails from social/directory snippets', () => {
    const html = `
      <div class="results">
        <div class="result results_links">
          <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.facebook.com%2FKovaiRoasters%2F">Kovai Roasters - Facebook</a>
          <div class="result__snippet">Specialty coffee in Tiruppur. Visit us at https://kovairoasters.com/shop or follow instagram.com/kovairoasters. Email hello@kovairoasters.com</div>
        </div>
        <div class="result results_links">
          <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.instagram.com%2Fotherbrand%2F">OtherBrand (otherbrand.co.in) - Instagram</a>
          <div class="result__snippet">DM us or reach desk@onlyemail.org for wholesale.</div>
        </div>
      </div>
    `;

    const parsed = parseDuckDuckGoHtml(html, {
      businessName: 'Kovai Roasters',
      city: 'Tiruppur',
      denylist: DENYLIST,
    });

    expect(parsed.results).toHaveLength(2);
    expect(parsed.results.every((r) => r.isDenylisted)).toBe(true);

    // Both hidden external domains should be promoted as strong candidates;
    // denylisted instagram.com and email-only domain onlyemail.org should NOT be added.
    expect(parsed.candidateUrls.map((c) => c.domain)).toEqual([
      'kovairoasters.com',
      'otherbrand.co.in',
    ]);
    expect(parsed.candidateUrls[0]?.url).toBe('https://kovairoasters.com/shop');
    expect(parsed.candidateUrls[0]?.isStrongCandidate).toBe(true);
    expect(parsed.candidateUrls[0]?.strongMatchReasons).toContain('social_snippet_link');
    expect(parsed.candidateUrls[1]?.url).toBe('https://otherbrand.co.in/');
    expect(parsed.candidateUrls[1]?.isStrongCandidate).toBe(true);
    expect(parsed.candidateUrls[1]?.strongMatchReasons).toContain('social_snippet_link');

    // Emails extracted from social snippets should be attributed to the social result URL
    expect(parsed.emails).toEqual([
      {
        email: 'hello@kovairoasters.com',
        emailNorm: 'hello@kovairoasters.com',
        domain: 'kovairoasters.com',
        sourceUrl: 'https://www.facebook.com/KovaiRoasters/',
      },
      {
        email: 'desk@onlyemail.org',
        emailNorm: 'desk@onlyemail.org',
        domain: 'onlyemail.org',
        sourceUrl: 'https://www.instagram.com/otherbrand/',
      },
    ]);
  });
});
