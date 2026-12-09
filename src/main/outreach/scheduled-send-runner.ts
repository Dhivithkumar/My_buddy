import type { Logger } from 'pino';
import { computeSendWindowBounds, isInstantInsideRecipientSendWindow } from '../../core/outreach/send-window';
import { nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../../db/client';
import { ScheduledSendRepository } from '../../db/repo/scheduled-send-repo';
import { SettingRepository } from '../../db/repo/setting-repo';
import type { MainGmailSender } from '../gmail/send';
import type { MainAutoSendExecutor } from './autosend-executor';

/**
 * Lightweight Main-process timer that dispatches queued, durable-authorized
 * emails strictly inside each recipient's local 09:30–11:30 window.
 * Never keeps an OS daemon alive when the window closes or app exits.
 */
export class ScheduledSendRunner {
  private readonly scheduledRepo: ScheduledSendRepository;
  private readonly settingRepo: SettingRepository;
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;

  constructor(
    db: SqliteDatabase,
    private readonly gmailSender: MainGmailSender,
    private readonly logger?: Logger,
    private readonly intervalMs = 30_000,
    private readonly autoSendExecutor?: MainAutoSendExecutor,
  ) {
    this.scheduledRepo = new ScheduledSendRepository(db);
    this.settingRepo = new SettingRepository(db);
  }

  start(): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(nowIso: string = nowIsoUtc()): Promise<{
    rolled: number;
    sent: number;
    failed: number;
    skipped: number;
  }> {
    if (this.isTicking) {
      return { rolled: 0, sent: 0, failed: 0, skipped: 0 };
    }
    this.isTicking = true;

    let rolled = 0;
    let sent = 0;
    let failed = 0;
    let skipped = 0;

    try {
      if (this.settingRepo.getGlobalSendingPaused()) {
        return { rolled: 0, sent: 0, failed: 0, skipped: 0 };
      }

      if (this.autoSendExecutor) {
        await this.autoSendExecutor.tick(nowIso);
      }

      // 1. Roll past-window queued items forward to tomorrow's recipient 09:30–11:30 window
      const expired = this.scheduledRepo.listExpiredWindowQueued(nowIso);
      for (const item of expired) {
        if (!item.recipientTimezone) {
          continue;
        }
        const nextBounds = computeSendWindowBounds(item.recipientTimezone, nowIso);
        this.scheduledRepo.rollWindowForward(
          item.id,
          nextBounds.windowStartUtc,
          nextBounds.windowEndUtc,
        );
        rolled += 1;
      }

      // 2. Dispatch eligible due items one at a time respecting spacing & daily cap
      const due = this.scheduledRepo.listDueQueued(nowIso);
      for (const item of due) {
        if (!item.recipientTimezone || !isInstantInsideRecipientSendWindow(item.recipientTimezone, nowIso)) {
          skipped += 1;
          continue;
        }

        const outcome = await this.gmailSender.sendAuthorizedScheduledDraft(item.id, { nowIso });
        if (outcome.sent) {
          sent += 1;
        } else if (outcome.invalidated) {
          skipped += 1;
        } else if (outcome.deferred) {
          skipped += 1;
        } else {
          failed += 1;
        }
      }

      return { rolled, sent, failed, skipped };
    } catch (err) {
      this.logger?.error({ err }, 'ScheduledSendRunner tick error');
      return { rolled, sent, failed, skipped };
    } finally {
      this.isTicking = false;
    }
  }
}
