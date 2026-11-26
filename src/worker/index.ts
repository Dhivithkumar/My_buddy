import type { SqliteDatabase } from '../db/client';
import { openDatabase } from '../db/client';
import { JobRepository } from '../db/job-repo';
import {
  MainToWorkerMessageSchema,
  type WorkerState,
  type WorkerToMainMessage,
} from '../shared/schemas';
import { executeDummyJob } from './jobs/dummy-job';
import { MemoryGuard } from './memory-guard';

const WORKER_ID = `worker-${process.pid}`;

let db: SqliteDatabase | null = null;
let jobRepo: JobRepository | null = null;
let pollTimer: NodeJS.Timeout | null = null;
let telemetryTimer: NodeJS.Timeout | null = null;
let pollIntervalMs = 500;
let leaseDurationMs = 15_000;
let shuttingDown = false;
let processing = false;
const memoryGuard = new MemoryGuard();
const shutdownAbortController = new AbortController();

function sendToMain(message: WorkerToMainMessage): void {
  if (process.parentPort) {
    process.parentPort.postMessage(message);
  }
}

function emitTelemetry(stateOverride?: WorkerState): void {
  const mem = memoryGuard.sample();
  const workerState: WorkerState =
    stateOverride ?? (shuttingDown ? 'stopping' : mem.paused ? 'paused_memory' : 'running');

  sendToMain({
    type: 'telemetry',
    workerState,
    memoryGuardPaused: mem.paused,
    memoryGuardReason: mem.reason,
    freeSystemMB: mem.freeSystemMB,
    totalSystemMB: mem.totalSystemMB,
    workerRssMB: mem.workerRssMB,
  });
}

async function processNextJob(): Promise<void> {
  if (shuttingDown || processing || !jobRepo) {
    return;
  }

  const mem = memoryGuard.sample();
  if (mem.paused) {
    emitTelemetry('paused_memory');
    return;
  }

  processing = true;
  try {
    while (!shuttingDown) {
      const currentMem = memoryGuard.sample();
      if (currentMem.paused) {
        emitTelemetry('paused_memory');
        break;
      }

      jobRepo.reclaimExpiredLeases();
      const job = jobRepo.claimNextJob(WORKER_ID, leaseDurationMs);
      if (!job) {
        break;
      }

      sendToMain({
        type: 'job-updated',
        jobId: job.id,
        status: job.status,
      });

      const heartbeatIntervalMs = Math.max(1000, Math.floor(leaseDurationMs / 3));
      const heartbeat = setInterval(() => {
        jobRepo?.renewLease(job.id, WORKER_ID, leaseDurationMs);
      }, heartbeatIntervalMs);

      try {
        if (job.type !== 'dummy') {
          throw new Error(`Unsupported job type: ${job.type}`);
        }
        const result = await executeDummyJob(job, shutdownAbortController.signal);
        jobRepo.completeJob(job.id, WORKER_ID, result);
        sendToMain({
          type: 'job-updated',
          jobId: job.id,
          status: 'completed',
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const updated = jobRepo.failJob(job.id, WORKER_ID, message);
        if (updated) {
          sendToMain({
            type: 'job-updated',
            jobId: updated.id,
            status: updated.status,
          });
        }
      } finally {
        clearInterval(heartbeat);
      }
    }
  } catch (err) {
    sendToMain({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    processing = false;
  }
}

function handleInit(msg: Extract<ReturnType<typeof MainToWorkerMessageSchema.parse>, { type: 'init' }>): void {
  if (db) {
    return;
  }

  pollIntervalMs = msg.pollIntervalMs;
  leaseDurationMs = msg.leaseDurationMs;

  db = openDatabase({ dbPath: msg.dbPath });
  jobRepo = new JobRepository(db);
  jobRepo.reclaimExpiredLeases();

  sendToMain({ type: 'ready', pid: process.pid });
  emitTelemetry('running');

  pollTimer = setInterval(() => {
    void processNextJob();
  }, pollIntervalMs);

  telemetryTimer = setInterval(() => {
    emitTelemetry();
  }, 5000);

  void processNextJob();
}

async function handleShutdown(): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  emitTelemetry('stopping');
  shutdownAbortController.abort();

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (telemetryTimer) {
    clearInterval(telemetryTimer);
    telemetryTimer = null;
  }

  const deadline = Date.now() + 3000;
  while (processing && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  if (db) {
    db.close();
    db = null;
    jobRepo = null;
  }

  sendToMain({ type: 'shutdown-ack' });
  process.exit(0);
}

if (process.parentPort) {
  process.parentPort.on('message', (event) => {
    const parsed = MainToWorkerMessageSchema.safeParse(event.data);
    if (!parsed.success) {
      sendToMain({
        type: 'error',
        message: `Invalid message from main process: ${parsed.error.message}`,
      });
      return;
    }

    const msg = parsed.data;
    switch (msg.type) {
      case 'init':
        handleInit(msg);
        break;
      case 'wake':
        void processNextJob();
        break;
      case 'shutdown':
        void handleShutdown();
        break;
    }
  });
}
