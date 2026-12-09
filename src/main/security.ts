import { session, type BrowserWindow } from 'electron';
import type { Logger } from 'pino';

export function buildCspPolicy(devServerOrigin: string | null): string {
  if (devServerOrigin) {
    const wsOrigin = devServerOrigin.replace(/^http/, 'ws');
    return [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' ${devServerOrigin}`,
      `style-src 'self' 'unsafe-inline' ${devServerOrigin}`,
      "img-src 'self' data:",
      "font-src 'self' data:",
      `connect-src 'self' ${devServerOrigin} ${wsOrigin}`,
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; ');
  }

  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}

export function isAllowedNavigationUrl(targetUrl: string, devServerOrigin: string | null): boolean {
  try {
    const parsed = new URL(targetUrl);
    if (devServerOrigin) {
      return parsed.origin === devServerOrigin;
    }
    return parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

export function installSessionSecurity(devServerOrigin: string | null, logger: Logger): void {
  const defaultSession = session.defaultSession;
  const csp = buildCspPolicy(devServerOrigin);

  defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    logger.warn({ permission }, 'Blocked renderer permission request');
    callback(false);
  });

  defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...details.responseHeaders };
    if (details.resourceType === 'mainFrame') {
      responseHeaders['Content-Security-Policy'] = [csp];
    }
    callback({ responseHeaders });
  });
}

export function attachWindowSecurityGuards(
  win: BrowserWindow,
  devServerOrigin: string | null,
  logger: Logger,
): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    logger.warn({ url }, 'Blocked window.open navigation attempt');
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigationUrl(url, devServerOrigin)) {
      logger.warn({ url }, 'Blocked unexpected navigation');
      event.preventDefault();
    }
  });
}

/**
 * Validates that an external link target is strictly a safe WhatsApp wa.me link
 * before handing it to OS shell.openExternal from the Main process.
 */
export function validateSafeWaMeExternalUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid external link format.');
  }

  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'wa.me') {
    throw new Error('Only https://wa.me external links may be opened from outreach scripts.');
  }

  if (!/^\/\d{7,16}$/.test(parsed.pathname)) {
    throw new Error('WhatsApp external link must contain a valid E.164 phone number path.');
  }

  const textParam = parsed.searchParams.get('text');
  const normalized = new URL(`https://wa.me${parsed.pathname}`);
  if (textParam && textParam.trim().length > 0) {
    normalized.searchParams.set('text', textParam);
  }
  return normalized.toString();
}
