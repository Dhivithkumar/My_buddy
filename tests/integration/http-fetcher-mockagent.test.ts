import { describe, expect, it } from 'vitest';
import { MockAgent } from 'undici';
import { parseDenylistDomains } from '../../src/core';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { CtCacheRepository } from '../../src/db/repo/ct-cache-repo';
import { QuotaRepository } from '../../src/db/repo/quota-repo';
import { GlobalRateGovernor } from '../../src/worker/governor';
import { lookupCrtShCandidates } from '../../src/worker/webintel/crt-sh';
import type { DnsAndTlsAdapter } from '../../src/worker/webintel/dns-tls';
import { fetchWebsiteSafely } from '../../src/worker/webintel/http-fetcher';

const DENYLIST = parseDenylistDomains(`
facebook.com
instagram.com
justdial.com
`);

function makeStubDns(publicIp = '93.184.216.34'): DnsAndTlsAdapter {
  return {
    async resolvePublicIps(hostname) {
      if (hostname === 'rebind-evil.in') {
        return {
          ok: false,
          addresses: [],
          failureCategory: 'ssrf_blocked',
          reason: 'DNS resolved rebind-evil.in to private IP 10.0.0.5',
        };
      }
      return { ok: true, addresses: [{ address: publicIp, family: 4 }] };
    },
    async inspectDomainDns() {
      return {
        checked: true,
        hasAddressRecords: true,
        aRecords: [publicIp],
        aaaaRecords: [],
        mxHosts: ['mx.example.in'],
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
        issuer: 'Test CA',
      };
    },
  };
}

describe('Phase 3 MockAgent HTTP fetcher & crt.sh integration', () => {
  it('follows allowed redirects, honors robots.txt, and caps subpage fetches cleanly', async () => {
    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();

    const pool = mockAgent.get('https://kovaitextiles.in');
    pool
      .intercept({ path: '/', method: 'HEAD' })
      .reply(301, '', { headers: { location: 'https://kovaitextiles.in/home' } });
    pool.intercept({ path: '/home', method: 'HEAD' }).reply(200, '');
    pool.intercept({ path: '/home', method: 'GET' }).reply(
      200,
      `<html>
        <head><meta name="viewport" content="width=device-width"/><title>Kovai Textiles</title></head>
        <body>
          <a href="/private-contact">Disallowed Contact</a>
          <a href="/contact-us">Contact Us</a>
          <a href="/about-us">About Us</a>
        </body>
      </html>`,
      { headers: { 'content-type': 'text/html' } },
    );
    pool.intercept({ path: '/robots.txt', method: 'GET' }).reply(
      200,
      `User-agent: *\nDisallow: /private-contact\nAllow: /contact-us\nAllow: /about-us\n`,
    );
    pool
      .intercept({ path: '/contact-us', method: 'GET' })
      .reply(200, '<a href="mailto:sales@kovaitextiles.in">Email</a>');
    pool
      .intercept({ path: '/about-us', method: 'GET' })
      .reply(200, '<p>Founded in Tiruppur 2010</p>');

    const result = await fetchWebsiteSafely('https://kovaitextiles.in/', {
      denylist: DENYLIST,
      dnsTlsAdapter: makeStubDns(),
      sharedDispatcher: mockAgent,
    });

    expect(result.observation.status).toBe(200);
    expect(result.observation.finalUrl).toBe('https://kovaitextiles.in/home');
    expect(result.fetchedSubpages.map((s) => s.url)).toEqual([
      'https://kovaitextiles.in/contact-us',
      'https://kovaitextiles.in/about-us',
    ]);
    expect(result.signals?.mailtoEmails).toEqual(['sales@kovaitextiles.in']);

    await mockAgent.close();
  });

  it('blocks HTTP redirects onto private IPs and stops redirects onto denylisted hosts', async () => {
    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();

    const evilPool = mockAgent.get('https://tricky.in');
    evilPool
      .intercept({ path: '/', method: 'HEAD' })
      .reply(302, '', { headers: { location: 'http://169.254.169.254/latest/meta-data' } });

    const ssrfBlocked = await fetchWebsiteSafely('https://tricky.in/', {
      denylist: DENYLIST,
      dnsTlsAdapter: makeStubDns(),
      sharedDispatcher: mockAgent,
    });
    expect(ssrfBlocked.observation.failureCategory).toBe('ssrf_blocked');

    const socialPool = mockAgent.get('https://redirect-social.in');
    socialPool
      .intercept({ path: '/', method: 'HEAD' })
      .reply(301, '', { headers: { location: 'https://www.facebook.com/mypage' } });

    const socialRedirect = await fetchWebsiteSafely('https://redirect-social.in/', {
      denylist: DENYLIST,
      dnsTlsAdapter: makeStubDns(),
      sharedDispatcher: mockAgent,
    });
    expect(socialRedirect.redirectedToDenylistedUrl).toBe('https://www.facebook.com/mypage');

    const rebindBlocked = await fetchWebsiteSafely('https://rebind-evil.in/', {
      denylist: DENYLIST,
      dnsTlsAdapter: makeStubDns(),
      sharedDispatcher: mockAgent,
    });
    expect(rebindBlocked.observation.failureCategory).toBe('ssrf_blocked');

    await mockAgent.close();
  });

  it('truncates oversized >2 MB responses safely', async () => {
    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    const bigPool = mockAgent.get('https://huge-site.in');
    const oversizedHtml = `<title>Huge Site</title>${'A'.repeat(2_300_000)}`;
    bigPool.intercept({ path: '/', method: 'HEAD' }).reply(200, '');
    bigPool.intercept({ path: '/', method: 'GET' }).reply(200, oversizedHtml);

    const result = await fetchWebsiteSafely('https://huge-site.in/', {
      denylist: DENYLIST,
      dnsTlsAdapter: makeStubDns(),
      sharedDispatcher: mockAgent,
    });
    expect(result.observation.status).toBe(200);
    expect(result.observation.truncatedBody).toBe(true);
    expect(result.signals?.title).toBe('Huge Site');

    await mockAgent.close();
  });

  it('caches crt.sh CT log lookups in SQLite and respects governor spacing', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    runMigrations(db);
    const quotaRepo = new QuotaRepository(db);
    const ctCacheRepo = new CtCacheRepository(db);
    let fetchCalls = 0;

    const governor = new GlobalRateGovernor({
      quotaRepo,
      sleepMs: async () => undefined,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify([
            { common_name: 'kovaidentals.in', name_value: '*.kovaidentals.in\nwww.kovaidentals.in' },
            { common_name: 'justdial.com', name_value: 'justdial.com' },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });

    const first = await lookupCrtShCandidates({
      businessDisplayName: 'Kovai Dentals',
      denylist: DENYLIST,
      governor,
      ctCacheRepo,
    });
    expect(first.fromCache).toBe(false);
    expect(first.domains).toEqual(['kovaidentals.in']);
    expect(fetchCalls).toBe(1);

    const second = await lookupCrtShCandidates({
      businessDisplayName: 'Kovai Dentals',
      denylist: DENYLIST,
      governor,
      ctCacheRepo,
    });
    expect(second.fromCache).toBe(true);
    expect(second.domains).toEqual(['kovaidentals.in']);
    expect(fetchCalls).toBe(1);

    db.close();
  });
});
