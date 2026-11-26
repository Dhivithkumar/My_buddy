import { app, ipcMain } from 'electron';
import type { Logger } from 'pino';
import type { JobRepository } from '../db/job-repo';
import { IPC_CHANNELS } from '../shared/ipc-contract';
import { parseEnqueueDummyInput, parseListJobsInput } from '../shared/ipc-validation';
import type { AppStatus } from '../shared/schemas';
import type { WorkerHost } from './worker-host';

export interface IpcDependencies {
  jobRepo: JobRepository;
  workerHost: WorkerHost;
  logger: Logger;
  dbPath: string;
  appliedMigrations: string[];
  getStartupMs: () => number;
  broadcastStatus: () => void;
}

const BYTES_PER_MB = 1024 * 1024;

export function buildAppStatus(deps: IpcDependencies): AppStatus {
  const telemetry = deps.workerHost.getTelemetry();
  return {
    appName: 'My Buddy AI',
    appVersion: app.getVersion(),
    startupMs: deps.getStartupMs(),
    platform: `${process.platform} (${process.arch})`,
    workerState: telemetry.workerState,
    workerPid: telemetry.workerPid,
    memoryGuardPaused: telemetry.memoryGuardPaused,
    memoryGuardReason: telemetry.memoryGuardReason,
    freeSystemMB: telemetry.freeSystemMB,
    totalSystemMB: telemetry.totalSystemMB,
    mainRssMB: Math.round(process.memoryUsage().rss / BYTES_PER_MB),
    workerRssMB: telemetry.workerRssMB,
    dbPath: deps.dbPath,
    appliedMigrations: [...deps.appliedMigrations],
  };
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  ipcMain.handle(IPC_CHANNELS.APP_GET_STATUS, () => {
    return buildAppStatus(deps);
  });

  ipcMain.handle(IPC_CHANNELS.JOBS_ENQUEUE_DUMMY, (_event, rawInput: unknown) => {
    try {
      const payload = parseEnqueueDummyInput(rawInput);
      const job = deps.jobRepo.enqueueDummy(payload);
      deps.logger.info({ jobId: job.id, label: payload.label }, 'Enqueued dummy background job');
      deps.workerHost.wake();
      deps.broadcastStatus();
      return job;
    } catch (err) {
      deps.logger.warn(
        { error: err instanceof Error ? err.message : String(err) },
        'Rejected invalid enqueueDummy IPC input',
      );
      throw err;
    }
  });

  ipcMain.handle(IPC_CHANNELS.JOBS_LIST_RECENT, (_event, rawInput: unknown) => {
    try {
      const { limit } = parseListJobsInput(rawInput);
      return deps.jobRepo.listRecent(limit);
    } catch (err) {
      deps.logger.warn(
        { error: err instanceof Error ? err.message : String(err) },
        'Rejected invalid listRecent IPC input',
      );
      throw err;
    }
  });
}
