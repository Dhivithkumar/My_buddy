import os from 'node:os';
import { utilityProcess, type UtilityProcess } from 'electron';
import type { Logger } from 'pino';
import { z } from 'zod';
import { openDatabase, type SqliteDatabase } from '../db/client';
import { QuotaRepository } from '../db/repo/quota-repo';
import { SecretRepository } from '../db/repo/secret-repo';
import {
  WorkerToMainMessageSchema,
  type MainToWorkerMessage,
  type WorkerState,
} from '../shared/schemas';
import type {
  DailyProgressEvent,
  ResearchProgressEvent,
  ScoringProgressEvent,
} from '../shared/types';
import { GlobalRateGovernor } from '../worker/governor';
import { MainQualificationAiHelper } from './ai/qualification-helper';
import { MainSecretVault } from './gmail/token-store';

const WorkerAiDisambiguateRequestSchema = z
  .object({
    type: z.literal('ai_disambiguate_website'),
    requestId: z.string().min(1),
    payload: z.object({
      businessName: z.string(),
      city: z.string().nullable().optional(),
      countryCode: z.string().nullable().optional(),
      category: z.string().nullable().optional(),
      results: z.array(
        z.object({
          title: z.string(),
          url: z.string(),
          snippet: z.string().nullable().optional(),
        }),
      ),
    }),
  })
  .strict();

const WorkerAiExtractEmailsRequestSchema = z
  .object({
    type: z.literal('ai_extract_snippet_emails'),
    requestId: z.string().min(1),
    payload: z.object({
      businessName: z.string(),
      snippets: z.array(
        z.object({
          url: z.string().nullable().optional(),
          text: z.string(),
        }),
      ),
    }),
  })
  .strict();

const WorkerAiRequestSchema = z.discriminatedUnion('type', [
  WorkerAiDisambiguateRequestSchema,
  WorkerAiExtractEmailsRequestSchema,
]);

export interface WorkerTelemetry {
  workerState: WorkerState;
  workerPid: number | null;
  memoryGuardPaused: boolean;
  memoryGuardReason: string;
  freeSystemMB: number;
  totalSystemMB: number;
  workerRssMB: number;
}

const BYTES_PER_MB = 1024 * 1024;

export class WorkerHost {
  private child: UtilityProcess | null = null;
  private stopping = false;
  private restartAttempts = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private aiDb: SqliteDatabase | null = null;
  private aiHelper: MainQualificationAiHelper | null = null;
  private telemetry: WorkerTelemetry = {
    workerState: 'stopped',
    workerPid: null,
    memoryGuardPaused: false,
    memoryGuardReason: 'Worker not started yet',
    freeSystemMB: Math.round(os.freemem() / BYTES_PER_MB),
    totalSystemMB: Math.max(1, Math.round(os.totalmem() / BYTES_PER_MB)),
    workerRssMB: 0,
  };

  constructor(
    private readonly workerEntryPath: string,
    private readonly dbPath: string,
    private readonly dataDir: string,
    private readonly logger: Logger,
    private readonly onTelemetryOrJobChange: () => void,
    private readonly onDiscoveryProgress?: (payload: { campaignId: string; runId: string }) => void,
    private readonly onResearchProgress?: (payload: ResearchProgressEvent) => void,
    private readonly onScoringProgress?: (payload: ScoringProgressEvent) => void,
    private readonly onDailyProgress?: (payload: DailyProgressEvent) => void,
    private readonly onDailyReadyForDrafting?: (payload: {
      dailyRunId: string;
      eligibleBusinessIds: string[];
    }) => void,
  ) {}

  start(): void {
    if (this.child || this.stopping) {
      return;
    }

    this.telemetry = {
      ...this.telemetry,
      workerState: 'starting',
    };

    const child = utilityProcess.fork(this.workerEntryPath, [], {
      serviceName: 'my-buddy-worker',
    });
    this.child = child;

    child.on('spawn', () => {
      this.logger.info({ pid: child.pid }, 'Utility worker spawned');
      this.send({
        type: 'init',
        dbPath: this.dbPath,
        dataDir: this.dataDir,
        pollIntervalMs: 500,
        leaseDurationMs: 15_000,
      });
    });

    child.on('message', (rawMessage) => {
      const aiReq = WorkerAiRequestSchema.safeParse(rawMessage);
      if (aiReq.success) {
        void this.handleAiRequest(aiReq.data);
        return;
      }

      const parsed = WorkerToMainMessageSchema.safeParse(rawMessage);
      if (!parsed.success) {
        this.logger.warn({ error: parsed.error.message }, 'Ignored invalid message from worker');
        return;
      }

      const msg = parsed.data;
      switch (msg.type) {
        case 'ready':
          this.restartAttempts = 0;
          this.telemetry = {
            ...this.telemetry,
            workerPid: msg.pid,
            workerState: 'running',
          };
          this.onTelemetryOrJobChange();
          break;
        case 'telemetry':
          this.telemetry = {
            ...this.telemetry,
            workerState: msg.workerState,
            memoryGuardPaused: msg.memoryGuardPaused,
            memoryGuardReason: msg.memoryGuardReason,
            freeSystemMB: msg.freeSystemMB,
            totalSystemMB: msg.totalSystemMB,
            workerRssMB: msg.workerRssMB,
          };
          this.onTelemetryOrJobChange();
          break;
        case 'job-updated':
          this.logger.debug({ jobId: msg.jobId, status: msg.status }, 'Worker updated job');
          this.onTelemetryOrJobChange();
          break;
        case 'discovery-progress':
          this.onDiscoveryProgress?.({ campaignId: msg.campaignId, runId: msg.runId });
          this.onTelemetryOrJobChange();
          break;
        case 'research-progress':
          this.onResearchProgress?.({
            campaignId: msg.campaignId,
            businessId: msg.businessId,
            processed: msg.processed,
            total: msg.total,
            status: msg.status,
            message: msg.message,
          });
          this.onTelemetryOrJobChange();
          break;
        case 'scoring-progress':
          this.onScoringProgress?.({
            campaignId: msg.campaignId,
            businessId: msg.businessId,
            stage: msg.stage,
            processed: msg.processed,
            total: msg.total,
            status: msg.status,
            message: msg.message,
          });
          this.onTelemetryOrJobChange();
          break;
        case 'daily-progress':
          this.onDailyProgress?.({
            dailyRunId: msg.dailyRunId,
            status: msg.status,
            freshDiscoveredCount: msg.freshDiscoveredCount,
            freshQualifiedCount: msg.freshQualifiedCount,
            duplicatesSkippedCount: msg.duplicatesSkippedCount,
            marketsProcessedCount: msg.marketsProcessedCount,
            message: msg.message,
          });
          this.onTelemetryOrJobChange();
          break;
        case 'daily-ready-for-drafting':
          this.onDailyReadyForDrafting?.({
            dailyRunId: msg.dailyRunId,
            eligibleBusinessIds: msg.eligibleBusinessIds,
          });
          break;
        case 'shutdown-ack':
          this.logger.info('Worker acknowledged shutdown');
          break;
        case 'error':
          this.logger.error({ workerError: msg.message }, 'Worker reported error');
          break;
      }
    });

    child.on('exit', (code) => {
      this.logger.info({ code, stopping: this.stopping }, 'Utility worker exited');
      this.child = null;
      this.telemetry = {
        ...this.telemetry,
        workerPid: null,
        workerRssMB: 0,
        workerState: this.stopping ? 'stopped' : code === 0 ? 'stopped' : 'error',
      };
      this.onTelemetryOrJobChange();

      if (!this.stopping && code !== 0 && this.restartAttempts < 5) {
        const delayMs = Math.min(10_000, 500 * Math.pow(2, this.restartAttempts));
        this.restartAttempts += 1;
        this.logger.warn({ delayMs, attempt: this.restartAttempts }, 'Scheduling worker restart');
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          this.start();
        }, delayMs);
      }
    });
  }

  wake(): void {
    this.send({ type: 'wake' });
  }

  getTelemetry(): WorkerTelemetry {
    return { ...this.telemetry };
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    const child = this.child;
    if (!child) {
      this.telemetry.workerState = 'stopped';
      return;
    }

    this.telemetry.workerState = 'stopping';

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        resolve();
      };

      const timeout = setTimeout(() => {
        this.logger.warn('Worker shutdown timed out; forcing termination');
        child.kill();
        finish();
      }, 4000);

      child.once('exit', finish);
      this.send({ type: 'shutdown' });
    });

    this.child = null;
    this.telemetry.workerPid = null;
    this.telemetry.workerState = 'stopped';
    if (this.aiDb) {
      try {
        this.aiDb.close();
      } catch {
        // Ignore close errors during shutdown
      }
      this.aiDb = null;
      this.aiHelper = null;
    }
  }

  private getOrCreateAiHelper(): MainQualificationAiHelper | null {
    if (this.aiHelper) {
      return this.aiHelper;
    }
    try {
      const db = openDatabase({ dbPath: this.dbPath });
      const secretVault = new MainSecretVault(new SecretRepository(db));
      const governor = new GlobalRateGovernor({
        quotaRepo: new QuotaRepository(db),
        logger: this.logger,
      });
      this.aiDb = db;
      this.aiHelper = new MainQualificationAiHelper({
        db,
        secretVault,
        governor,
        logger: this.logger,
      });
      return this.aiHelper;
    } catch (err) {
      this.logger.warn(
        { error: err instanceof Error ? err.message : String(err) },
        'Failed to initialize main AI qualification helper',
      );
      return null;
    }
  }

  private async handleAiRequest(req: z.infer<typeof WorkerAiRequestSchema>): Promise<void> {
    const child = this.child;
    if (!child) {
      return;
    }
    try {
      const helper = this.getOrCreateAiHelper();
      if (!helper) {
        child.postMessage({ type: 'ai_response', requestId: req.requestId, result: null });
        return;
      }
      const result =
        req.type === 'ai_disambiguate_website'
          ? await helper.disambiguateWebsiteWithAi(req.payload)
          : await helper.extractSnippetEmailsWithAi(req.payload);
      this.child?.postMessage({
        type: 'ai_response',
        requestId: req.requestId,
        result,
      });
    } catch (err) {
      this.child?.postMessage({
        type: 'ai_response',
        requestId: req.requestId,
        result: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private send(message: MainToWorkerMessage): void {
    if (!this.child) {
      return;
    }
    this.child.postMessage(message);
  }
}
