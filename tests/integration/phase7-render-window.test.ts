import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { EvidenceRepository } from '../../src/db/repo/evidence-repo';
import { Phase7EvidenceRepository } from '../../src/db/repo/phase7-evidence-repo';
import {
  MainRenderWindowManager,
  type RenderWindowFactory,
  type RenderWindowLike,
} from '../../src/main/render-window';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  session: { fromPartition: vi.fn() },
  dialog: { showSaveDialog: vi.fn() },
  app: { getPath: vi.fn(() => os.tmpdir()) },
}));

const tempDirs: string[] = [];

function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-render-int-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createFakeWindowFactory(options: {
  domHtml?: string;
  finalUrl?: string;
  loadDelayMs?: number;
  triggerPopupUrl?: string;
  triggerDownload?: boolean;
  triggerUnauthorizedRedirect?: string;
}) {
  let destroyedCount = 0;
  let capturedPopupResult: { action: string } | null = null;
  let capturedNavPrevented = false;
  let capturedDownloadPrevented = false;

  const factory: RenderWindowFactory = () => {
    let destroyed = false;
    let windowOpenHandler: ((d: { url: string }) => { action: 'deny' }) | null = null;
    const listeners = new Map<string, Array<(ev: { preventDefault(): void }, arg: string) => void>>();
    const sessionListeners = new Map<string, Array<(ev: { preventDefault(): void }, item: unknown) => void>>();

    const win: RenderWindowLike = {
      isDestroyed: () => destroyed,
      destroy: () => {
        if (!destroyed) {
          destroyed = true;
          destroyedCount += 1;
        }
      },
      webContents: {
        loadURL: async () => {
          if (options.loadDelayMs) {
            await new Promise((r) => setTimeout(r, options.loadDelayMs));
          }
          if (options.triggerPopupUrl && windowOpenHandler) {
            capturedPopupResult = windowOpenHandler({ url: options.triggerPopupUrl });
          }
          if (options.triggerDownload) {
            for (const fn of sessionListeners.get('will-download') ?? []) {
              fn({ preventDefault: () => { capturedDownloadPrevented = true; } }, {});
            }
          }
          if (options.triggerUnauthorizedRedirect) {
            for (const fn of listeners.get('will-navigate') ?? []) {
              fn(
                { preventDefault: () => { capturedNavPrevented = true; } },
                options.triggerUnauthorizedRedirect,
              );
            }
          }
        },
        executeJavaScript: async <T>() => (options.domHtml ?? '<html><body>Rendered SPA Content</body></html>') as T,
        capturePage: async () => ({
          getSize: () => ({ width: 1280, height: 800 }),
          resize: () => ({ toJPEG: () => Buffer.from('fake-jpeg-bytes') }),
          toJPEG: () => Buffer.from('fake-jpeg-bytes'),
          toPNG: () => Buffer.from('fake-png-bytes'),
        }),
        printToPDF: async () => Buffer.from('%PDF-1.4\n%fake'),
        getURL: () => options.finalUrl ?? 'https://spa-clinic.example/',
        setWindowOpenHandler: (handler) => {
          windowOpenHandler = handler;
        },
        on: (event, listener) => {
          const list = listeners.get(event) ?? [];
          list.push(listener);
          listeners.set(event, list);
        },
        session: {
          setPermissionRequestHandler: () => {},
          on: (event, listener) => {
            const list = sessionListeners.get(event) ?? [];
            list.push(listener);
            sessionListeners.set(event, list);
          },
        },
      },
    };
    return win;
  };

  return {
    factory,
    getStats: () => ({
      destroyedCount,
      capturedPopupResult,
      capturedNavPrevented,
      capturedDownloadPrevented,
    }),
  };
}

describe('Hidden RenderWindow isolation, screenshot capture & audited deletion', () => {
  it('blocks popups, downloads & unauthorized navigation, extracts DOM & destroys window cleanly', async () => {
    const dir = createTempDir();
    const fake = createFakeWindowFactory({
      domHtml: `
        <html>
          <head><meta name="generator" content="WordPress 6.5" /></head>
          <body>
            <h1>Rendered SPA Clinic Care</h1>
            <p>Book online via <iframe src="https://calendly.com/clinic/book"></iframe> and browse our extensive dental care services page for patients across Pune.</p>
          </body>
        </html>
      `,
      finalUrl: 'https://spa-clinic.example/',
      triggerPopupUrl: 'https://ads.evil.example/popup',
      triggerDownload: true,
      triggerUnauthorizedRedirect: 'https://evil-phish.example/steal',
    });

    const mgr = new MainRenderWindowManager(dir, fake.factory);
    const outcome = await mgr.renderWebsiteAndCapture({
      targetUrl: 'https://spa-clinic.example/',
      captureScreenshot: true,
    });

    expect(outcome.failed).toBe(false);
    expect(outcome.timedOut).toBe(false);
    expect(outcome.visibleTextSample).toContain('Rendered SPA Clinic Care');
    expect(outcome.detectors?.booking.detectedLabel).toBe('External Booking Widget');
    expect(outcome.blockedEvents).toEqual(
      expect.arrayContaining([
        'blocked_popup:https://ads.evil.example/popup',
        'blocked_download',
        'blocked_navigation:https://evil-phish.example/steal',
      ]),
    );
    expect(outcome.screenshot).not.toBeNull();
    expect(fs.existsSync(outcome.screenshot!.artifactPath)).toBe(true);

    const stats = fake.getStats();
    expect(stats.destroyedCount).toBe(1);
    expect(stats.capturedPopupResult).toEqual({ action: 'deny' });
    expect(stats.capturedDownloadPrevented).toBe(true);
    expect(stats.capturedNavPrevented).toBe(true);
  });

  it('aborts on timeout and always destroys hidden BrowserWindow in finally', async () => {
    const dir = createTempDir();
    const fake = createFakeWindowFactory({ loadDelayMs: 2500 });
    const mgr = new MainRenderWindowManager(dir, fake.factory);

    const outcome = await mgr.renderWebsiteAndCapture({
      targetUrl: 'https://slow.example/',
      timeoutMs: 1000,
    });

    expect(outcome.timedOut).toBe(true);
    expect(outcome.failed).toBe(true);
    expect(outcome.screenshot).toBeNull();
    expect(fake.getStats().destroyedCount).toBe(1);
    expect(mgr.isRenderingActive()).toBe(false);
  });

  it('Decision 6: deletes screenshot file first, clears artifact_path while retaining metadata & logging screenshot_deleted, and rolls back if unlink fails', () => {
    const dir = createTempDir();
    const db = openDatabase({ dbPath: path.join(dir, 'test.db') });
    runMigrations(db);

    try {
      const bizRepo = new BusinessRepository(db);
      db.prepare(
        `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, status, do_not_contact, created_at, updated_at)
         VALUES ('biz_shot', 'Audit Delete Clinic', 'audit delete clinic', 'clinic', 'Pune', 'IN', 'discovered', 0, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
      ).run();
      const biz = bizRepo.getById('biz_shot')!;

      const screenshotsRoot = path.join(dir, 'artifacts', 'screenshots');
      fs.mkdirSync(screenshotsRoot, { recursive: true });
      const fileBytes = Buffer.from('jpeg-image-payload');
      const filePath = path.join(screenshotsRoot, 'shot1.jpg');
      fs.writeFileSync(filePath, fileBytes);
      const hash = crypto.createHash('sha256').update(fileBytes).digest('hex');

      const evRepo = new EvidenceRepository(db);
      const ev = evRepo.append({
        businessId: biz.id,
        kind: 'screenshot',
        url: 'https://clinic.example',
        observedAt: '2026-11-27T09:30:00.000Z',
        artifactPath: filePath,
        value: {
          mimeType: 'image/jpeg',
          fileSizeBytes: fileBytes.byteLength,
          sha256Hash: hash,
          sourceUrl: 'https://clinic.example',
          capturedAt: '2026-11-27T09:30:00.000Z',
        },
        collectorVersion: '0.3.0',
      });

      const phase7Repo = new Phase7EvidenceRepository(db);

      // Simulate filesystem unlink error: MUST retain artifact_path and record zero screenshot_deleted audit row
      expect(() =>
        phase7Repo.deleteScreenshotArtifact({
          evidenceId: ev.id,
          allowedArtifactsRoot: screenshotsRoot,
          unlinkFile: () => {
            throw new Error('EPERM: file locked');
          },
        }),
      ).toThrow(/EPERM/);

      expect(evRepo.getById(ev.id)?.artifactPath).toBe(filePath);
      expect(fs.existsSync(filePath)).toBe(true);
      const auditCountBefore = db
        .prepare<[], { cnt: number }>("SELECT COUNT(*) as cnt FROM audit_log WHERE action = 'screenshot_deleted'")
        .get()!.cnt;
      expect(auditCountBefore).toBe(0);

      // Normal delete: removes file, sets artifact_path = NULL, retains observation metadata & logs screenshot_deleted
      const res = phase7Repo.deleteScreenshotArtifact({
        evidenceId: ev.id,
        allowedArtifactsRoot: screenshotsRoot,
      });
      expect(res.deleted).toBe(true);
      expect(fs.existsSync(filePath)).toBe(false);

      const preserved = evRepo.getById(ev.id)!;
      expect(preserved.artifactPath).toBeNull();
      expect(preserved.url).toBe('https://clinic.example');
      expect(preserved.observedAt).toBe('2026-11-27T09:30:00.000Z');
      expect(preserved.valueJson).toContain(hash);

      const auditRow = db
        .prepare<[], { action: string; entity_id: string; after_json: string }>(
          "SELECT action, entity_id, after_json FROM audit_log WHERE action = 'screenshot_deleted'",
        )
        .get();
      expect(auditRow?.entity_id).toBe(ev.id);
      expect(auditRow?.after_json).toContain(hash);
    } finally {
      db.close();
    }
  });
});
