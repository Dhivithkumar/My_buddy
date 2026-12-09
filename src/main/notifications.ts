import type { Logger } from 'pino';

export type DesktopNotifier = (title: string, body: string) => void;

/**
 * Safely displays a native OS desktop notification from Electron Main when supported.
 * Never throws and suppresses UI toasts during headless/Vitest runs.
 */
export function showDesktopNotification(
  title: string,
  body: string,
  logger?: Logger,
): boolean {
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    return false;
  }

  try {
    // Dynamic require avoids loading Electron in unit tests that only import helpers.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electronMod = require('electron') as {
      Notification?: {
        isSupported?: () => boolean;
        new (opts: { title: string; body: string }): { show: () => void };
      };
    };
    const ElectronNotification = electronMod?.Notification;
    if (
      ElectronNotification &&
      typeof ElectronNotification.isSupported === 'function' &&
      ElectronNotification.isSupported()
    ) {
      const toast = new ElectronNotification({ title, body });
      toast.show();
      return true;
    }
    return false;
  } catch (err) {
    logger?.debug({ err, title }, 'Desktop notification skipped cleanly');
    return false;
  }
}
