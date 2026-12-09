import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  parseAndValidateCategories,
  parseDenylistDomains,
} from '../core';
import {
  SnippetEmailExtractionSchema,
  WebsiteDisambiguationResultSchema,
  type SnippetEmailExtractionInput,
  type SnippetEmailExtractionResult,
  type WebsiteDisambiguationInput,
  type WebsiteDisambiguationResult,
} from '../core/ai';
import type { SqliteDatabase } from '../db/client';
import { openDatabase } from '../db/client';
import { JobRepository } from '../db/job-repo';
import { CategoryRepository } from '../db/repo/category-repo';
import { LearningRepository } from '../db/repo/learning-repo';
import { QuotaRepository } from '../db/repo/quota-repo';
import { createLogger } from '../main/logger';
import {
  MainToWorkerMessageSchema,
  type CategoryDefinition,
  type WorkerState,
  type WorkerToMainMessage,
} from '../shared/schemas';
import { GlobalRateGovernor } from './governor';
import {
  executeDiscoveryJob,
  type DiscoveryJobPayload,
} from './jobs/discovery-job';
import { setWorkerQualificationAiHandlers } from './jobs/discovery-qualifier';
import { executeDummyJob } from './jobs/dummy-job';
import {
  executeExtractRefreshJob,
  type ExtractRefreshPayload,
} from './jobs/extract-refresh-job';
import {
  executeCampaignWebsiteResearchJob,
  executeSingleBusinessResearchJob,
  type BusinessWebsiteResearchPayload,
  type CampaignWebsiteResearchPayload,
} from './jobs/website-research-job';
import {
  executeOpportunityMatchJob,
  executeScoringRunJob,
  NonRetryableJobError,
  type OpportunityMatchJobPayload,
  type ScoringRunJobPayload,
} from './jobs/opportunity-scoring-job';
import {
  executeDailyLeadDropCycle,
  type DailyLeadDropPayload,
} from './daily';
import { MemoryGuard } from './memory-guard';

const WORKER_ID = `worker-${process.pid}`;
const workerLogger = createLogger({ name: 'my-buddy-worker' });

let db: SqliteDatabase | null = null;
let jobRepo: JobRepository | null = null;
let governor: GlobalRateGovernor | null = null;
let loadedCategories: CategoryDefinition[] = [];
let loadedDenylist: Set<string> = new Set();
let pollTimer: NodeJS.Timeout | null = null;
let telemetryTimer: NodeJS.Timeout | null = null;
let pollIntervalMs = 500;
let leaseDurationMs = 15_000;
let shuttingDown = false;
let processing = false;
const memoryGuard = new MemoryGuard();
const shutdownAbortController = new AbortController();
const AI_BRIDGE_TIMEOUT_MS = 12_000;

const MainAiResponseSchema = z
  .object({
    type: z.literal('ai_response'),
    requestId: z.string().min(1),
    result: z.unknown().nullable(),
    error: z.string().optional(),
  })
  .strict();

interface PendingAiRequest {
  resolve: (value: unknown) => void;
  timer: NodeJS.Timeout;
}

const pendingAiRequests = new Map<string, PendingAiRequest>();
let aiRequestSeq = 0;

function requestAiFromMain<T>(
  type: 'ai_disambiguate_website' | 'ai_extract_snippet_emails',
  payload: WebsiteDisambiguationInput | SnippetEmailExtractionInput,
  schema: z.ZodType<T>,
  timeoutMs = AI_BRIDGE_TIMEOUT_MS,
): Promise<T | null> {
  if (!process.parentPort || shuttingDown) {
    return Promise.resolve(null);
  }

  const requestId = `ai_${process.pid}_${++aiRequestSeq}`;
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => {
      pendingAiRequests.delete(requestId);
      resolve(null);
    }, timeoutMs);

    pendingAiRequests.set(requestId, {
      timer,
      resolve: (rawResult) => {
        if (rawResult === null || rawResult === undefined) {
          resolve(null);
          return;
        }
        const parsed = schema.safeParse(rawResult);
        resolve(parsed.success ? parsed.data : null);
      },
    });

    try {
      process.parentPort?.postMessage({
        type,
        requestId,
        payload,
      });
    } catch {
      clearTimeout(timer);
      pendingAiRequests.delete(requestId);
      resolve(null);
    }
  });
}

function resolvePendingAiResponse(raw: unknown): boolean {
  const parsed = MainAiResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return false;
  }
  const pending = pendingAiRequests.get(parsed.data.requestId);
  if (!pending) {
    return true;
  }
  pendingAiRequests.delete(parsed.data.requestId);
  clearTimeout(pending.timer);
  pending.resolve(parsed.data.result);
  return true;
}

function clearPendingAiRequests(): void {
  for (const [id, pending] of pendingAiRequests.entries()) {
    clearTimeout(pending.timer);
    pending.resolve(null);
    pendingAiRequests.delete(id);
  }
}

function sendToMain(message: WorkerToMainMessage): void {
  if (process.parentPort) {
    process.parentPort.postMessage(message);
  }
}

function loadWorkerStaticData(dataDir?: string): void {
  const candidates = [
    dataDir ?? '',
    path.resolve(process.cwd(), 'data'),
    path.resolve(__dirname, '../../data'),
  ].filter((p) => p.length > 0);

  const resolvedDir = candidates.find((p) => fs.existsSync(p));
  if (!resolvedDir) {
    return;
  }

  const catFile = path.join(resolvedDir, 'categories.json');
  if (fs.existsSync(catFile)) {
    const parsed = parseAndValidateCategories(fs.readFileSync(catFile, 'utf8'));
    loadedCategories = parsed.categories;
  }

  const denyFile = path.join(resolvedDir, 'denylist-domains.txt');
  if (fs.existsSync(denyFile)) {
    loadedDenylist = parseDenylistDomains(fs.readFileSync(denyFile, 'utf8'));
  }
}

function resolveActiveCategories(): CategoryDefinition[] {
  if (!db) {
    return loadedCategories;
  }
  try {
    const dbCategories = new CategoryRepository(db).listAll();
    if (dbCategories.length === 0) {
      return loadedCategories;
    }
    const merged = new Map<string, CategoryDefinition>();
    for (const c of loadedCategories) {
      merged.set(c.code, c);
    }
    for (const c of dbCategories) {
      merged.set(c.code, {
        code: c.code,
        name: c.name,
        description: c.description,
        active: c.active,
        osmTags: c.osmTags,
      });
    }
    return Array.from(merged.values());
  } catch {
    return loadedCategories;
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
  if (shuttingDown || processing || !jobRepo || !db || !governor) {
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
        if (job.type === 'dummy') {
          const result = await executeDummyJob(job, shutdownAbortController.signal);
          jobRepo.completeJob(job.id, WORKER_ID, result);
          sendToMain({
            type: 'job-updated',
            jobId: job.id,
            status: 'completed',
          });
        } else if (job.type === 'campaign_discovery') {
          const payload = JSON.parse(job.payloadJson) as DiscoveryJobPayload;
          const runResult = await executeDiscoveryJob(
            {
              db,
              governor,
              categories: resolveActiveCategories(),
              denylistDomains: loadedDenylist,
              logger: workerLogger,
              memoryGuard,
              onProgress: (run) => {
                sendToMain({
                  type: 'discovery-progress',
                  campaignId: run.campaignId,
                  runId: run.id,
                });
              },
            },
            payload,
            shutdownAbortController.signal,
          );

          if (shutdownAbortController.signal.aborted) {
            jobRepo.releaseOnShutdown(job.id, WORKER_ID);
          } else {
            jobRepo.completeJob(job.id, WORKER_ID, {
              runId: runResult.id,
              state: runResult.state,
            });
          }

          sendToMain({
            type: 'discovery-progress',
            campaignId: runResult.campaignId,
            runId: runResult.id,
          });
          sendToMain({
            type: 'job-updated',
            jobId: job.id,
            status: shutdownAbortController.signal.aborted ? 'queued' : 'completed',
          });
        } else if (job.type === 'extract_refresh') {
          const payload = JSON.parse(job.payloadJson) as ExtractRefreshPayload;
          const result = await executeExtractRefreshJob(db, payload);
          jobRepo.completeJob(job.id, WORKER_ID, result);
          sendToMain({
            type: 'job-updated',
            jobId: job.id,
            status: 'completed',
          });
        } else if (job.type === 'campaign_website_research') {
          const payload = JSON.parse(job.payloadJson) as CampaignWebsiteResearchPayload;
          const result = await executeCampaignWebsiteResearchJob(
            db,
            {
              denylist: loadedDenylist,
              governor,
              memoryGuard,
              reporter: {
                onProgress: (ev) => {
                  sendToMain({ type: 'research-progress', ...ev });
                },
              },
            },
            payload,
            shutdownAbortController.signal,
          );
          jobRepo.completeJob(job.id, WORKER_ID, result);
          sendToMain({
            type: 'job-updated',
            jobId: job.id,
            status: 'completed',
          });
        } else if (job.type === 'business_website_research') {
          const payload = JSON.parse(job.payloadJson) as BusinessWebsiteResearchPayload;
          const result = await executeSingleBusinessResearchJob(
            db,
            {
              denylist: loadedDenylist,
              governor,
              reporter: {
                onProgress: (ev) => {
                  sendToMain({ type: 'research-progress', ...ev });
                },
              },
            },
            payload,
            shutdownAbortController.signal,
          );
          jobRepo.completeJob(job.id, WORKER_ID, result);
          sendToMain({
            type: 'job-updated',
            jobId: job.id,
            status: 'completed',
          });
        } else if (job.type === 'opportunity.match') {
          const payload = JSON.parse(job.payloadJson) as OpportunityMatchJobPayload;
          const result = await executeOpportunityMatchJob(
            db,
            {
              categories: resolveActiveCategories(),
              memoryGuard,
              reporter: {
                onProgress: (ev) => {
                  sendToMain({ type: 'scoring-progress', ...ev });
                },
              },
            },
            payload,
            shutdownAbortController.signal,
          );
          jobRepo.completeJob(job.id, WORKER_ID, result);
          sendToMain({
            type: 'job-updated',
            jobId: job.id,
            status: 'completed',
          });
        } else if (job.type === 'scoring.run') {
          const payload = JSON.parse(job.payloadJson) as ScoringRunJobPayload;
          const result = await executeScoringRunJob(
            db,
            {
              categories: resolveActiveCategories(),
              memoryGuard,
              reporter: {
                onProgress: (ev) => {
                  sendToMain({ type: 'scoring-progress', ...ev });
                },
              },
            },
            payload,
            shutdownAbortController.signal,
          );
          jobRepo.completeJob(job.id, WORKER_ID, result);
          sendToMain({
            type: 'job-updated',
            jobId: job.id,
            status: 'completed',
          });
        } else if (job.type === 'learning.analyze') {
          const payload = JSON.parse(job.payloadJson) as { campaignId?: string | null };
          const summary = new LearningRepository(db).runAnalysisAndPersist(payload.campaignId ?? null);
          jobRepo.completeJob(job.id, WORKER_ID, {
            ready: summary.ready,
            totalSends: summary.totalSends,
            suggestionsCount: summary.savedSuggestions.length,
          });
          sendToMain({
            type: 'job-updated',
            jobId: job.id,
            status: 'completed',
          });
        } else if (job.type === 'daily.lead_drop') {
          const payload = JSON.parse(job.payloadJson) as DailyLeadDropPayload;
          const result = await executeDailyLeadDropCycle(
            {
              db,
              governor,
              memoryGuard,
              categories: resolveActiveCategories(),
              denylistDomains: loadedDenylist,
              logger: workerLogger,
              onProgress: (ev) => {
                sendToMain({ type: 'daily-progress', ...ev });
              },
            },
            payload,
            shutdownAbortController.signal,
          );

          if (shutdownAbortController.signal.aborted && result.pausedForMemory) {
            jobRepo.releaseOnShutdown(job.id, WORKER_ID);
          } else {
            jobRepo.completeJob(job.id, WORKER_ID, result);
            sendToMain({
              type: 'job-updated',
              jobId: job.id,
              status: 'completed',
            });
            if (result.readyForDrafting && result.eligibleBusinessIds.length > 0) {
              sendToMain({
                type: 'daily-ready-for-drafting',
                dailyRunId: result.dailyRunId,
                eligibleBusinessIds: result.eligibleBusinessIds,
              });
            }
          }
        } else {
          throw new NonRetryableJobError(`Unsupported job type: ${job.type}`);
        }
      } catch (err) {
        if (shutdownAbortController.signal.aborted) {
          jobRepo.releaseOnShutdown(job.id, WORKER_ID);
          break;
        }
        const message = err instanceof Error ? err.message : String(err);
        const updated =
          err instanceof NonRetryableJobError
            ? jobRepo.failJobNonRetryable(job.id, WORKER_ID, message)
            : jobRepo.failJob(job.id, WORKER_ID, message);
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

function handleInit(
  msg: Extract<ReturnType<typeof MainToWorkerMessageSchema.parse>, { type: 'init' }>,
): void {
  if (db) {
    return;
  }

  pollIntervalMs = msg.pollIntervalMs;
  leaseDurationMs = msg.leaseDurationMs;

  loadWorkerStaticData(msg.dataDir);
  db = openDatabase({ dbPath: msg.dbPath });
  jobRepo = new JobRepository(db);
  governor = new GlobalRateGovernor({
    quotaRepo: new QuotaRepository(db),
    logger: workerLogger,
  });
  jobRepo.reclaimExpiredLeases();

  if (process.env.VITEST !== 'true') {
    setWorkerQualificationAiHandlers({
      aiDisambiguateWebsite: (input): Promise<WebsiteDisambiguationResult | null> =>
        requestAiFromMain('ai_disambiguate_website', input, WebsiteDisambiguationResultSchema),
      aiExtractSnippetEmails: (input): Promise<SnippetEmailExtractionResult | null> =>
        requestAiFromMain('ai_extract_snippet_emails', input, SnippetEmailExtractionSchema),
    });
  }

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
  clearPendingAiRequests();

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
    governor = null;
  }

  sendToMain({ type: 'shutdown-ack' });
  process.exit(0);
}

if (process.parentPort) {
  process.parentPort.on('message', (event) => {
    if (resolvePendingAiResponse(event.data)) {
      return;
    }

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
