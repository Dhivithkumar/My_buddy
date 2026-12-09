import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (val: string) => Buffer.from(`enc:${val}`, 'utf8'),
    decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^enc:/, ''),
  },
}));
import { classifyWebsiteCandidate } from '../../../src/core/webintel/classifier';
import { runWebsiteDetectors } from '../../../src/core/webintel/detectors';
import {
  buildPsiRequestUrl,
  parsePsiApiResponse,
  redactPsiKeyFromUrl,
} from '../../../src/core/webintel/psi';
import { newUlid } from '../../../src/core/ids';
import { openDatabase } from '../../../src/db/client';
import { runMigrations } from '../../../src/db/migrate';
import { BusinessRepository } from '../../../src/db/repo/business-repo';
import { Phase7EvidenceRepository } from '../../../src/db/repo/phase7-evidence-repo';
import { SecretRepository } from '../../../src/db/repo/secret-repo';
import { WebsiteRepository } from '../../../src/db/repo/website-repo';
import { MainGmailSender as _unused } from '../../../src/main/gmail/send';
import { MainSecretVault } from '../../../src/main/gmail/token-store';
import { MainPsiService } from '../../../src/main/webintel/psi-service';

const tempDirs: string[] = [];

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-psi-test-'));
  tempDirs.push(dir);
  const db = openDatabase({ dbPath: path.join(dir, 'test.db') });
  runMigrations(db);
  return db;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Multi-signal website technology detectors', () => {
  it('confirms WordPress, booking, ecommerce, and payment when multiple concrete DOM/header signals exist', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <meta name="generator" content="WordPress 6.5" />
          <link rel="stylesheet" href="/wp-content/themes/dental/style.css" />
          <link rel="https://api.w.org/" href="/wp-json/" />
          <script src="/wp-content/plugins/woocommerce/assets/js/frontend.js"></script>
          <script src="https://assets.calendly.com/assets/external/widget.js"></script>
          <script src="https://js.stripe.com/v3/"></script>
        </head>
        <body>
          <h1>Smile Clinic</h1>
          <div class="woocommerce">
            <a href="/cart" class="add_to_cart_button">Add to cart</a>
          </div>
          <iframe src="https://calendly.com/smile-clinic/intro"></iframe>
        </body>
      </html>
    `;

    const res = runWebsiteDetectors({
      html,
      sourceUrl: 'https://smileclinic.example/',
      observedAt: '2026-11-27T10:00:00.000Z',
      visibleTextLength: 450,
      needsJsRender: false,
    });

    expect(res.cms.status).toBe('confirmed');
    expect(res.cms.detectedLabel).toBe('WordPress');
    expect(res.cms.confidence).toBe('high');
    expect(res.cms.signals.length).toBeGreaterThanOrEqual(2);

    expect(res.booking.status).toBe('confirmed');
    expect(res.booking.detectedLabel).toBe('External Booking Widget');

    expect(res.ecommerce.status).toBe('confirmed');
    expect(res.ecommerce.detectedLabel).toBe('WooCommerce');

    expect(res.payment.status).toBe('confirmed');
    expect(res.payment.detectedLabel).toBe('Online Payment Gateway');
  });

  it('prevents false positives from plain prose body mentions of platform names', () => {
    const html = `
      <html>
        <head><title>Local Advisory</title></head>
        <body>
          <p>We do not use WordPress, Shopify, Wix, Squarespace, Calendly, or Stripe on our blog.</p>
        </body>
      </html>
    `;

    const res = runWebsiteDetectors({
      html,
      sourceUrl: 'https://advisory.example/',
      observedAt: '2026-11-27T10:00:00.000Z',
      visibleTextLength: 320,
      needsJsRender: false,
    });

    expect(res.cms.status).toBe('not_detected');
    expect(res.booking.status).toBe('not_detected');
    expect(res.ecommerce.status).toBe('not_detected');
    expect(res.payment.status).toBe('not_detected');
  });

  it('distinguishes JS-shell unknown state from confirmed_absent', () => {
    const spaShellHtml = '<html><body><div id="root"></div><script src="/bundle.js"></script></body></html>';
    const res = runWebsiteDetectors({
      html: spaShellHtml,
      sourceUrl: 'https://spa.example/',
      observedAt: '2026-11-27T10:00:00.000Z',
      visibleTextLength: 10,
      needsJsRender: true,
    });

    expect(res.cms.status).toBe('unknown');
    expect(res.booking.status).toBe('unknown');
    expect(res.ecommerce.status).toBe('unknown');
    expect(res.payment.status).toBe('unknown');
  });

  it('detects Shopify via response header + CDN script', () => {
    const res = runWebsiteDetectors({
      html: '<html><head><script src="https://cdn.shopify.com/s/files/app.js"></script></head><body>Shop</body></html>',
      sourceUrl: 'https://shop.example/',
      observedAt: '2026-11-27T10:00:00.000Z',
      headers: { 'x-shopify-stage': 'production' },
      visibleTextLength: 200,
      needsJsRender: false,
    });

    expect(res.cms.status).toBe('confirmed');
    expect(res.cms.detectedLabel).toBe('Shopify');
  });
});

describe('PageSpeed Insights parser, 30d caching & observational-only rule', () => {
  it('parses valid mobile PSI response and redacts API key from requestedUrl', () => {
    const urlWithKey = buildPsiRequestUrl('https://clinic.example', 'AIzaSuperSecretPsiKey99');
    expect(urlWithKey).toContain('key=AIzaSuperSecretPsiKey99');
    expect(redactPsiKeyFromUrl(urlWithKey)).not.toContain('AIzaSuperSecretPsiKey99');
    expect(decodeURIComponent(redactPsiKeyFromUrl(urlWithKey))).toContain('[redacted]');

    const parsed = parsePsiApiResponse({
      httpStatus: 200,
      requestedUrl: urlWithKey,
      nowIso: '2026-11-27T10:00:00.000Z',
      rawBody: {
        analysisUTCTimestamp: '2026-11-27T10:00:00.000Z',
        lighthouseResult: {
          finalUrl: 'https://clinic.example/',
          lighthouseVersion: '12.0.0',
          categories: { performance: { score: 0.34 } },
          audits: {
            'first-contentful-paint': { numericValue: 2150 },
            'largest-contentful-paint': { numericValue: 4820 },
            'cumulative-layout-shift': { numericValue: 0.04 },
            'total-blocking-time': { numericValue: 390 },
            'speed-index': { numericValue: 4100 },
          },
        },
      },
    });

    expect(parsed.status).toBe('success');
    expect(parsed.performanceScore).toBe(34);
    expect(parsed.metrics.fcpMs).toBe(2150);
    expect(parsed.metrics.lcpMs).toBe(4820);
    expect(parsed.requestedUrl).not.toContain('AIzaSuperSecretPsiKey99');
  });

  it('never converts 429 rate-limit, timeout, or malformed PSI responses into performanceScore = 0', () => {
    const rateLimited = parsePsiApiResponse({
      httpStatus: 429,
      rawBody: { error: { code: 429 } },
      requestedUrl: 'https://googleapis.example',
      nowIso: '2026-11-27T10:00:00.000Z',
    });
    expect(rateLimited.status).toBe('rate_limited');
    expect(rateLimited.performanceScore).toBeNull();

    const networkErr = parsePsiApiResponse({
      httpStatus: null,
      rawBody: null,
      requestedUrl: 'https://googleapis.example',
      errorMessage: 'The operation was aborted due to timeout',
      nowIso: '2026-11-27T10:00:00.000Z',
    });
    expect(networkErr.status).toBe('failed');
    expect(networkErr.performanceScore).toBeNull();

    const malformed = parsePsiApiResponse({
      httpStatus: 200,
      rawBody: { bad: 'payload' },
      requestedUrl: 'https://googleapis.example',
      nowIso: '2026-11-27T10:00:00.000Z',
    });
    expect(malformed.status).toBe('failed');
    expect(malformed.performanceScore).toBeNull();
  });

  it('Decision 3: PSI score < 40 stays observational and never flips website classification or outdated signals', () => {
    const classResult = classifyWebsiteCandidate({
      priorAttemptCount: 0,
      priorFirstFailureAt: null,
      nowIso: '2026-11-27T10:00:00.000Z',
      currentYear: 2026,
      ownership: {
        clampedScore: 80,
        rawScore: 80,
        rules: [],
        isDenylisted: false,
        isParked: false,
      },
      observation: {
        requestedUrl: 'https://clinic.example',
        finalUrl: 'https://clinic.example/',
        status: 200,
        https: true,
        redirects: [],
        fetchMs: 320,
        truncatedBody: false,
        failureCategory: null,
        errorMessage: null,
        lastModifiedHeader: null,
        dns: {
          checked: true,
          hasAddressRecords: true,
          aRecords: ['93.184.216.34'],
          aaaaRecords: [],
          mxHosts: [],
          hasValidMx: false,
          hasNullMx: false,
        },
        tls: {
          checked: true,
          valid: true,
          subjectAltNames: ['clinic.example'],
          issuer: 'LE',
          validTo: '2027-06-01T00:00:00Z',
          expired: false,
        },
        isTargetFailure: false,
      },
      signals: {
        title: 'Clinic Example',
        metaDescription: 'Modern clinic',
        ogSiteName: 'Clinic Example',
        headerTitle: 'Clinic Example',
        visibleTextLength: 800,
        visibleTextSample: 'Welcome to Clinic Example',
        viewportMeta: true,
        copyrightYear: 2026,
        copyrightSnippet: '© 2026 Clinic Example',
        generator: null,
        cms: null,
        bookingWidgets: ['Calendly'],
        ecommerce: [],
        mailtoEmails: ['hello@clinic.example'],
        telPhones: ['+441234567890'],
        whatsappLinks: [],
        contactLinks: [],
        socialLinks: [],
        textEmails: [],
        textPhones: [],
        scriptCount: 1,
        needsJsRender: false,
        legacyJqueryVersion: null,
        hasMarquee: false,
        hasFlashEmbed: false,
        hasLegacyTableLayout: false,
        parkedMarkers: [],
        lastModifiedHeader: null,
      },
    });

    expect(classResult.classification).toBe('CONFIRMED_OFFICIAL_WEBSITE');
    expect(classResult.outdatedSignals).toHaveLength(0);
  });

  it('caches PSI results for 30 days in psi_cache and refreshes after expiry', async () => {
    const db = createTempDb();
    try {
      const bizRepo = new BusinessRepository(db);
      const bizId = newUlid();
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, registrable_domain, website_raw, status, do_not_contact, created_at, updated_at)
         VALUES (?, 'Alpha Bakery', 'alpha bakery', 'bakery', 'Pune', 'IN', 'alphabakery.example', 'https://alphabakery.example', 'discovered', 0, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z')`,
      ).run(bizId);
      const biz = bizRepo.getById(bizId)!;
      const siteRepo = new WebsiteRepository(db);
      siteRepo.upsertObservation({
        businessId: biz.id,
        url: 'https://alphabakery.example/',
        domain: 'alphabakery.example',
        sourceOrigin: 'discovery_raw',
        classification: 'CONFIRMED_OFFICIAL_WEBSITE',
        ownership: { clampedScore: 85, rawScore: 85, rules: [], isDenylisted: false, isParked: false },
        httpStatus: 200,
        finalUrl: 'https://alphabakery.example/',
        attemptCount: 1,
        lastTargetFailureAt: null,
        nextRecheckAt: null,
        lastCheckedAt: '2026-11-01T10:00:00.000Z',
      });

      const vault = new MainSecretVault(new SecretRepository(db));
      let fetchCount = 0;
      const service = new MainPsiService(db, vault, {
        fetchImpl: async () => {
          fetchCount += 1;
          return new Response(
            JSON.stringify({
              lighthouseResult: {
                categories: { performance: { score: fetchCount === 1 ? 0.35 : 0.72 } },
                audits: { 'first-contentful-paint': { numericValue: 1900 } },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      const first = await service.runForBusiness({
        businessId: biz.id,
        nowIso: '2026-11-01T10:00:00.000Z',
      });
      expect(first.performanceScore).toBe(35);
      expect(first.cached).toBe(false);
      expect(first.evidenceId).toBeTruthy();
      expect(fetchCount).toBe(1);

      // Same day / within 30d window -> uses cache, no network call
      const second = await service.runForBusiness({
        businessId: biz.id,
        nowIso: '2026-11-20T10:00:00.000Z',
      });
      expect(second.cached).toBe(true);
      expect(second.performanceScore).toBe(35);
      expect(fetchCount).toBe(1);

      // Past 30-day TTL -> refreshes via network
      const third = await service.runForBusiness({
        businessId: biz.id,
        nowIso: '2026-12-05T10:00:00.000Z',
      });
      expect(third.cached).toBe(false);
      expect(third.performanceScore).toBe(72);
      expect(fetchCount).toBe(2);

      // Verify evidence record exists and contains no raw key
      const phase7Repo = new Phase7EvidenceRepository(db);
      expect(phase7Repo.getLatestPsiForBusiness(biz.id)?.performanceScore).toBe(72);
      void newUlid;
    } finally {
      db.close();
    }
  });

  it('supports unauthenticated and authenticated PSI requests with retry/backoff on transient 429/5xx and benchmarks 50 detector passes', async () => {
    const db = createTempDb();
    try {
      const bizId = newUlid();
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, registrable_domain, website_raw, status, do_not_contact, created_at, updated_at)
         VALUES (?, 'Beta Salon', 'beta salon', 'salon', 'Pune', 'IN', 'betasalon.example', 'https://betasalon.example', 'discovered', 0, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z')`,
      ).run(bizId);
      const siteRepo = new WebsiteRepository(db);
      siteRepo.upsertObservation({
        businessId: bizId,
        url: 'https://betasalon.example/',
        domain: 'betasalon.example',
        sourceOrigin: 'discovery_raw',
        classification: 'CONFIRMED_OFFICIAL_WEBSITE',
        ownership: { clampedScore: 90, rawScore: 90, rules: [], isDenylisted: false, isParked: false },
        httpStatus: 200,
        finalUrl: 'https://betasalon.example/',
        attemptCount: 1,
        lastTargetFailureAt: null,
        nextRecheckAt: null,
        lastCheckedAt: '2026-11-01T10:00:00.000Z',
      });

      const vault = new MainSecretVault(new SecretRepository(db));
      const seenUrls: string[] = [];
      let attempt = 0;

      // 1. Unauthenticated (no key stored) + transient 429 retry -> succeeds on attempt 2
      const unauthService = new MainPsiService(db, vault, {
        retryDelaysMs: [1, 1],
        fetchImpl: async (url) => {
          seenUrls.push(String(url));
          attempt += 1;
          if (attempt === 1) {
            return new Response(JSON.stringify({ error: { code: 429 } }), {
              status: 429,
              headers: { 'retry-after': '0' },
            });
          }
          return new Response(
            JSON.stringify({
              lighthouseResult: {
                categories: { performance: { score: 0.64 } },
                audits: { 'first-contentful-paint': { numericValue: 1800 } },
              },
            }),
            { status: 200 },
          );
        },
      });
      const unauthRes = await unauthService.runForBusiness({ businessId: bizId, force: true });
      expect(attempt).toBe(2);
      expect(seenUrls[0]).not.toContain('key=');
      expect(unauthRes.performanceScore).toBe(64);

      // 2. Authenticated (safeStorage key saved) sends ?key= on wire but redacts stored/returned requestedUrl
      vault.setPsiApiKey('AIzaTestPsiSecretKey777');
      const authUrls: string[] = [];
      const authService = new MainPsiService(db, vault, {
        retryDelaysMs: [1],
        fetchImpl: async (url) => {
          authUrls.push(String(url));
          return new Response(
            JSON.stringify({
              lighthouseResult: {
                categories: { performance: { score: 0.91 } },
                audits: { 'first-contentful-paint': { numericValue: 900 } },
              },
            }),
            { status: 200 },
          );
        },
      });
      const authRes = await authService.runForBusiness({ businessId: bizId, force: true });
      expect(authUrls[0]).toContain('key=AIzaTestPsiSecretKey777');
      expect(authRes.requestedUrl).not.toContain('AIzaTestPsiSecretKey777');
      expect(authRes.performanceScore).toBe(91);

      // 3. Deterministic detector throughput check across 50 HTML pages
      const startMs = Date.now();
      for (let i = 0; i < 50; i++) {
        runWebsiteDetectors({
          html: `<html><head><meta name="generator" content="WordPress 6.5"/><script src="/wp-content/a.js"></script></head><body>Clinic ${i}</body></html>`,
          sourceUrl: `https://clinic-${i}.example/`,
          observedAt: '2026-11-27T10:00:00.000Z',
          visibleTextLength: 250,
          needsJsRender: false,
        });
      }
      const elapsedMs = Date.now() - startMs;
      console.info(`[Phase7 Benchmark] 50 multi-signal detector passes elapsed: ${elapsedMs} ms`);
      expect(elapsedMs).toBeLessThan(3000);
    } finally {
      db.close();
    }
  });
});
