import type { Logger } from 'pino';
import { nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../../db/client';
import type { JobRepository } from '../../db/job-repo';
import { DailyRunRepository } from '../../db/repo/daily-run-repo';
import { ScheduledSendRepository } from '../../db/repo/scheduled-send-repo';
import { SettingRepository } from '../../db/repo/setting-repo';
import type {
  DailyLeadDropSummaryDto,
  DailyProgressEvent,
  DailyRunRecordDto,
  DraftProgressEvent,
} from '../../shared/types';
import type { MainDraftRunner } from '../ai/draft-runner';
import type { WorkerHost } from '../worker-host';
import type { WindowsTaskScheduler } from './task-scheduler';

const INCOMPATIBLE_HEAVY_JOB_TYPES = new Set([
  'campaign_discovery',
  'extract_refresh',
  'campaign_website_research',
]);

export function getLocalCalendarDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export class DailyLeadDropCoordinator {
  private readonly dailyRepo: DailyRunRepository;
  private readonly scheduledRepo: ScheduledSendRepository;
  private readonly settingRepo: SettingRepository;

  constructor(
    private readonly db: SqliteDatabase,
    private readonly jobRepo: JobRepository,
    private readonly workerHost: WorkerHost,
    private readonly draftRunner: MainDraftRunner,
    private readonly taskScheduler: WindowsTaskScheduler,
    private readonly logger: Logger,
    private readonly isOnBatteryPower: () => boolean,
    private readonly broadcastDailyProgress?: (event: DailyProgressEvent) => void,
    private readonly broadcastDraftProgress?: (event: DraftProgressEvent) => void,
    private readonly notify?: (title: string, body: string) => void,
  ) {
    this.dailyRepo = new DailyRunRepository(db);
    this.scheduledRepo = new ScheduledSendRepository(db);
    this.settingRepo = new SettingRepository(db);
  }

  async getSummary(): Promise<DailyLeadDropSummaryDto> {
    const config = this.settingRepo.getDailyLeadDropConfig();
    const schedulerStatus = await this.taskScheduler.getStatus();
    const latestRun = this.dailyRepo.getLatestRun();
    const latestMarketLogs = latestRun
      ? this.dailyRepo.listMarketLogsForRun(latestRun.id)
      : [];
    const scheduledQueueCounts = this.scheduledRepo.getQueueCounts();

    return {
      config,
      schedulerStatus,
      latestRun,
      latestMarketLogs,
      scheduledQueueCounts,
    };
  }

  async initializeOnStartup(options: {
    launchedWithDailyArg: boolean;
  }): Promise<void> {
    const config = this.settingRepo.getDailyLeadDropConfig();

    try {
      const status = await this.taskScheduler.repairIfPathDrifted(config.enabled);
      this.settingRepo.updateDailyLeadDropConfig({
        configuredExePath: status.currentExePath,
        lastSchedulerStatus: status.registered ? 'registered' : 'not_registered',
        lastSchedulerError: status.error,
        lastSchedulerCheckedAt: nowIsoUtc(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn({ err: msg }, 'Task Scheduler startup verification failed');
      this.settingRepo.updateDailyLeadDropConfig({
        lastSchedulerStatus: 'error',
        lastSchedulerError: msg,
        lastSchedulerCheckedAt: nowIsoUtc(),
      });
    }

    if (options.launchedWithDailyArg && config.enabled) {
      await this.triggerCycle({
        triggerSource: 'task_scheduler',
        allowRetryFailedOrPartial: false,
      });
    }
  }

  async triggerCycle(input: {
    triggerSource: 'task_scheduler' | 'manual';
    allowRetryFailedOrPartial?: boolean;
  }): Promise<{
    started: boolean;
    reason: string | null;
    run: DailyRunRecordDto | null;
  }> {
    const config = this.settingRepo.getDailyLeadDropConfig();
    if (input.triggerSource === 'task_scheduler' && !config.enabled) {
      return {
        started: false,
        reason: 'Daily Lead Drop is disabled in Settings.',
        run: this.dailyRepo.getLatestRun(),
      };
    }

    // Refuse starting a daily cycle if an incompatible heavy job is active
    const recentJobs = this.jobRepo.listRecent(30);
    const activeHeavy = recentJobs.find(
      (j) =>
        (j.status === 'queued' || j.status === 'running') &&
        INCOMPATIBLE_HEAVY_JOB_TYPES.has(j.type),
    );
    if (activeHeavy) {
      return {
        started: false,
        reason: `Skipped Daily Lead Drop while incompatible heavy job (${activeHeavy.type}) is ${activeHeavy.status}.`,
        run: this.dailyRepo.getLatestRun(),
      };
    }

    const runDateLocal = getLocalCalendarDateKey();
    const res = this.dailyRepo.createOrResumeRun({
      runDateLocal,
      triggerSource: input.triggerSource,
      allowRetryFailedOrPartial: Boolean(input.allowRetryFailedOrPartial),
    });

    if (res.action === 'already_completed' || res.action === 'already_running') {
      return {
        started: false,
        reason:
          res.action === 'already_completed'
            ? `Daily Lead Drop for ${runDateLocal} already completed today.`
            : `Daily Lead Drop for ${runDateLocal} is already ${res.run.status}.`,
        run: res.run,
      };
    }

    const dedupeKey = `daily_lead_drop:${runDateLocal}`;
    const enqueued = this.jobRepo.enqueueJob(
      'daily.lead_drop',
      {
        dailyRunId: res.run.id,
        onBatteryPower: this.isOnBatteryPower(),
      },
      {
        dedupeKey,
        maxAttempts: 2,
      },
    );

    if (enqueued.status !== 'queued' && enqueued.status !== 'running') {
      return {
        started: false,
        reason: `Daily job is in unexpected state: ${enqueued.status}`,
        run: res.run,
      };
    }

    this.workerHost.wake();
    return {
      started: true,
      reason: null,
      run: res.run,
    };
  }

  async handleReadyForDrafting(payload: {
    dailyRunId: string;
    eligibleBusinessIds: string[];
  }): Promise<void> {
    const run = this.dailyRepo.getRunById(payload.dailyRunId);
    if (!run) {
      return;
    }

    try {
      const batchResult = await this.draftRunner.generateDraftsForDailyLeadDrop({
        businessIds: payload.eligibleBusinessIds,
        onProgress: this.broadcastDraftProgress,
      });

      const draftedBusinessIds = batchResult.drafts.map((d) => d.draft.businessId);
      this.dailyRepo.markLeadsDrafted(
        run.id,
        draftedBusinessIds,
        batchResult.drafts.length,
      );

      const refreshed = this.dailyRepo.getRunById(run.id)!;
      const targetQualified = this.settingRepo.getDailyLeadDropConfig().dailyQualifiedTarget;
      const finalStatus = refreshed.freshQualifiedCount >= targetQualified ? 'completed' : 'partial';
      const notifiedAt = nowIsoUtc();
      const updated = this.dailyRepo.updateRunPatch(run.id, {
        status: finalStatus,
        notificationSentAt: notifiedAt,
        finishedAt: notifiedAt,
      });

      this.notify?.(
        'Daily Lead Drop Ready',
        `${updated.freshQualifiedCount} fresh qualified lead(s) found and ${batchResult.drafts.length} draft(s) waiting for your review.`,
      );

      this.broadcastDailyProgress?.({
        dailyRunId: updated.id,
        status: updated.status,
        freshDiscoveredCount: updated.freshDiscoveredCount,
        freshQualifiedCount: updated.freshQualifiedCount,
        duplicatesSkippedCount: updated.duplicatesSkippedCount,
        marketsProcessedCount: updated.marketsProcessedCount,
        message: `Prepared ${batchResult.drafts.length} daily drafts awaiting approval.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error({ err: msg, dailyRunId: run.id }, 'Daily Lead Drop draft stage failed');
      const failedRun = this.dailyRepo.updateRunPatch(run.id, {
        status: 'partial',
        errorMessage: msg,
        finishedAt: nowIsoUtc(),
      });
      this.broadcastDailyProgress?.({
        dailyRunId: failedRun.id,
        status: failedRun.status,
        freshDiscoveredCount: failedRun.freshDiscoveredCount,
        freshQualifiedCount: failedRun.freshQualifiedCount,
        duplicatesSkippedCount: failedRun.duplicatesSkippedCount,
        marketsProcessedCount: failedRun.marketsProcessedCount,
        message: `Draft generation partially failed: ${msg}`,
      });
    }
  }
}
