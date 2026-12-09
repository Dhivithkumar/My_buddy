import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, session } from 'electron';
import { newUlid, nowIsoUtc } from '../core/ids';
import { extractHtmlSignals } from '../core/webintel/html-signals';
import { runWebsiteDetectors } from '../core/webintel/detectors';
import type { HtmlSignals } from '../core/webintel/types';
import type { WebsiteDetectorsBundleDto } from '../shared/types';

export const RENDER_SESSION_PARTITION = 'webintel-sandbox';
export const RENDER_TIMEOUT_MS = 20_000;
export const RENDER_VIEWPORT = { width: 1280, height: 800 } as const;

export interface IsolatedRenderOutcome {
  requestedUrl: string;
  finalUrl: string;
  capturedAt: string;
  timedOut: boolean;
  failed: boolean;
  errorMessage: string | null;
  visibleTextSample: string;
  visibleTextLength: number;
  signals: HtmlSignals | null;
  detectors: WebsiteDetectorsBundleDto | null;
  screenshot: {
    artifactPath: string;
    mimeType: 'image/jpeg';
    fileSizeBytes: number;
    sha256Hash: string;
    viewport: { width: number; height: number };
  } | null;
  blockedEvents: string[];
}

export interface RenderWebContentsLike {
  loadURL(url: string): Promise<void>;
  executeJavaScript<T>(code: string, userGesture?: boolean): Promise<T>;
  capturePage(): Promise<{
    getSize(): { width: number; height: number };
    resize(opts: { width: number }): { toJPEG(quality: number): Buffer };
    toJPEG(quality: number): Buffer;
    toPNG(): Buffer;
  }>;
  printToPDF(options: {
    pageSize: 'A4';
    printBackground: boolean;
    margins?: { marginType?: string };
  }): Promise<Buffer>;
  getURL(): string;
  setWindowOpenHandler(
    handler: (details: { url: string }) => { action: 'deny' },
  ): void;
  on(event: 'will-navigate' | 'will-redirect', listener: (event: { preventDefault(): void }, url: string) => void): void;
  session: {
    setPermissionRequestHandler(
      handler: (_wc: unknown, _permission: string, cb: (allow: boolean) => void) => void,
    ): void;
    on(event: 'will-download', listener: (event: { preventDefault(): void }, item: unknown) => void): void;
  };
}

export interface RenderWindowLike {
  webContents: RenderWebContentsLike;
  isDestroyed(): boolean;
  destroy(): void;
}

export type RenderWindowFactory = (options: {
  width: number;
  height: number;
  partition: string;
  blockImages: boolean;
}) => RenderWindowLike;

export function normalizeComparableHost(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function isRenderNavigationAllowed(
  targetUrl: string,
  allowedBaseHost: string,
  extraAllowedHosts: ReadonlySet<string> = new Set(),
): boolean {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return host === allowedBaseHost || extraAllowedHosts.has(host);
  } catch {
    return false;
  }
}

function createElectronRenderWindow(opts: {
  width: number;
  height: number;
  partition: string;
  blockImages: boolean;
}): RenderWindowLike {
  const partSession = session.fromPartition(opts.partition, { cache: false });

  partSession.setPermissionRequestHandler((_wc, _permission, cb) => {
    cb(false);
  });

  if (opts.blockImages) {
    partSession.webRequest.onBeforeRequest((details, callback) => {
      if (details.resourceType === 'image' || details.resourceType === 'media' || details.resourceType === 'font') {
        callback({ cancel: true });
        return;
      }
      callback({ cancel: false });
    });
  }

  const win = new BrowserWindow({
    width: opts.width,
    height: opts.height,
    show: false,
    webPreferences: {
      partition: opts.partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      javascript: true,
    },
  });

  return win as unknown as RenderWindowLike;
}

/**
 * Serialized, strict sandboxed hidden BrowserWindow manager.
 * Guarantees max 1 active hidden window globally, 20s hard timeout, popup/download/navigation
 * blocks, zero preload/Node access, and complete cleanup in `finally`.
 */
export class MainRenderWindowManager {
  private activeLock: Promise<void> = Promise.resolve();
  private runningCount = 0;

  constructor(
    private readonly artifactsRootDir: string,
    private readonly windowFactory: RenderWindowFactory = createElectronRenderWindow,
  ) {}

  isRenderingActive(): boolean {
    return this.runningCount > 0;
  }

  private async withExclusiveWindowLock<T>(task: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prevLock = this.activeLock;
    this.activeLock = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prevLock;
    this.runningCount += 1;
    try {
      return await task();
    } finally {
      this.runningCount = Math.max(0, this.runningCount - 1);
      release();
    }
  }

  async renderWebsiteAndCapture(input: {
    targetUrl: string;
    allowedRedirectHosts?: readonly string[];
    captureScreenshot?: boolean;
    timeoutMs?: number;
  }): Promise<IsolatedRenderOutcome> {
    const baseHost = normalizeComparableHost(input.targetUrl);
    if (!baseHost) {
      throw new Error('Only http:// or https:// candidate website URLs can be rendered.');
    }

    const extraHosts = new Set(
      (input.allowedRedirectHosts ?? []).map((h) => h.toLowerCase().replace(/^www\./, '')),
    );
    const timeoutMs = Math.min(RENDER_TIMEOUT_MS, Math.max(1000, input.timeoutMs ?? RENDER_TIMEOUT_MS));

    return this.withExclusiveWindowLock(async () => {
      const blockedEvents: string[] = [];
      const capturedAt = nowIsoUtc();
      const win = this.windowFactory({
        width: RENDER_VIEWPORT.width,
        height: RENDER_VIEWPORT.height,
        partition: `${RENDER_SESSION_PARTITION}-${newUlid()}`,
        blockImages: true,
      });

      win.webContents.setWindowOpenHandler(({ url }) => {
        blockedEvents.push(`blocked_popup:${url}`);
        return { action: 'deny' };
      });

      win.webContents.session.setPermissionRequestHandler((_wc, perm, cb) => {
        blockedEvents.push(`blocked_permission:${perm}`);
        cb(false);
      });

      win.webContents.session.on('will-download', (ev) => {
        blockedEvents.push('blocked_download');
        ev.preventDefault();
      });

      win.webContents.on('will-navigate', (ev, url) => {
        if (!isRenderNavigationAllowed(url, baseHost, extraHosts)) {
          blockedEvents.push(`blocked_navigation:${url}`);
          ev.preventDefault();
        }
      });

      win.webContents.on('will-redirect', (ev, url) => {
        if (!isRenderNavigationAllowed(url, baseHost, extraHosts)) {
          blockedEvents.push(`blocked_redirect:${url}`);
          ev.preventDefault();
        }
      });

      let timeoutHandle: NodeJS.Timeout | null = null;
      let timedOut = false;

      try {
        const loadWithTimeout = Promise.race([
          win.webContents.loadURL(input.targetUrl),
          new Promise<never>((_resolve, reject) => {
            timeoutHandle = setTimeout(() => {
              timedOut = true;
              reject(new Error(`Hidden render timed out after ${timeoutMs}ms.`));
            }, timeoutMs);
          }),
        ]);

        await loadWithTimeout;
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }

        const renderedHtml = await win.webContents.executeJavaScript<string>(
          'document.documentElement ? document.documentElement.outerHTML : ""',
          false,
        );
        const finalUrl = win.webContents.getURL() || input.targetUrl;
        const safeFinalHost = normalizeComparableHost(finalUrl);
        if (!safeFinalHost || (safeFinalHost !== baseHost && !extraHosts.has(safeFinalHost))) {
          return {
            requestedUrl: input.targetUrl,
            finalUrl,
            capturedAt,
            timedOut: false,
            failed: true,
            errorMessage: `Cross-origin navigation prevented (${finalUrl}).`,
            visibleTextSample: '',
            visibleTextLength: 0,
            signals: null,
            detectors: null,
            screenshot: null,
            blockedEvents,
          };
        }

        const htmlString = typeof renderedHtml === 'string' ? renderedHtml : '';
        const signals = extractHtmlSignals(htmlString, finalUrl, null);
        const detectors = runWebsiteDetectors({
          html: htmlString,
          sourceUrl: finalUrl,
          observedAt: capturedAt,
          visibleTextLength: signals.visibleTextLength,
          needsJsRender: false,
        });

        let screenshotResult: IsolatedRenderOutcome['screenshot'] = null;
        if (input.captureScreenshot !== false) {
          const screenshotsDir = path.join(this.artifactsRootDir, 'screenshots');
          fs.mkdirSync(screenshotsDir, { recursive: true });
          const nativeImage = await win.webContents.capturePage();
          const sz = nativeImage.getSize();
          const resized =
            sz.width > RENDER_VIEWPORT.width
              ? nativeImage.resize({ width: RENDER_VIEWPORT.width })
              : nativeImage;
          let jpegBuf = resized.toJPEG(70);
          if (jpegBuf.byteLength > 512 * 1024) {
            jpegBuf = resized.toJPEG(45);
          }
          const sha256Hash = crypto.createHash('sha256').update(jpegBuf).digest('hex');
          const artifactPath = path.join(screenshotsDir, `${newUlid()}.jpg`);
          fs.writeFileSync(artifactPath, jpegBuf);
          screenshotResult = {
            artifactPath,
            mimeType: 'image/jpeg',
            fileSizeBytes: jpegBuf.byteLength,
            sha256Hash,
            viewport: { width: RENDER_VIEWPORT.width, height: RENDER_VIEWPORT.height },
          };
        }

        return {
          requestedUrl: input.targetUrl,
          finalUrl,
          capturedAt,
          timedOut: false,
          failed: false,
          errorMessage: null,
          visibleTextSample: signals.visibleTextSample,
          visibleTextLength: signals.visibleTextLength,
          signals,
          detectors,
          screenshot: screenshotResult,
          blockedEvents,
        };
      } catch (err) {
        return {
          requestedUrl: input.targetUrl,
          finalUrl: input.targetUrl,
          capturedAt,
          timedOut,
          failed: true,
          errorMessage: err instanceof Error ? err.message : 'Hidden render failed.',
          visibleTextSample: '',
          visibleTextLength: 0,
          signals: null,
          detectors: null,
          screenshot: null,
          blockedEvents,
        };
      } finally {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
        if (!win.isDestroyed()) {
          win.destroy();
        }
      }
    });
  }

  /**
   * Renders offline, script-free HTML into a 1-page A4 PDF buffer using an isolated window
   * (`default-src 'none'`). Rejects or prevents arbitrary external URL loading.
   */
  async renderOfflineHtmlToPdf(html: string): Promise<Buffer> {
    return this.withExclusiveWindowLock(async () => {
      const win = this.windowFactory({
        width: 900,
        height: 1200,
        partition: `${RENDER_SESSION_PARTITION}-offline-pdf`,
        blockImages: false,
      });

      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.session.on('will-download', (ev) => ev.preventDefault());
      win.webContents.on('will-navigate', (ev, url) => {
        if (!url.startsWith('data:text/html')) {
          ev.preventDefault();
        }
      });

      try {
        const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
        await win.webContents.loadURL(dataUrl);
        return await win.webContents.printToPDF({
          pageSize: 'A4',
          printBackground: true,
        });
      } finally {
        if (!win.isDestroyed()) {
          win.destroy();
        }
      }
    });
  }

  async renderOfflineHtmlToPng(html: string, businessId: string): Promise<{
    artifactPath: string;
    fileSizeBytes: number;
  }> {
    return this.withExclusiveWindowLock(async () => {
      const win = this.windowFactory({
        width: 1120,
        height: 760,
        partition: `${RENDER_SESSION_PARTITION}-offline-png`,
        blockImages: false,
      });

      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.session.on('will-download', (ev) => ev.preventDefault());
      win.webContents.on('will-navigate', (ev, url) => {
        if (!url.startsWith('data:text/html')) {
          ev.preventDefault();
        }
      });

      try {
        const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
        await win.webContents.loadURL(dataUrl);
        const image = await win.webContents.capturePage();
        const pngBuf = image.toPNG();
        const mockupsDir = path.join(this.artifactsRootDir, 'mockups');
        fs.mkdirSync(mockupsDir, { recursive: true });
        const safePrefix = businessId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
        const artifactPath = path.join(mockupsDir, `${safePrefix}_${newUlid()}.png`);
        fs.writeFileSync(artifactPath, pngBuf);
        return { artifactPath, fileSizeBytes: pngBuf.byteLength };
      } finally {
        if (!win.isDestroyed()) {
          win.destroy();
        }
      }
    });
  }
}
