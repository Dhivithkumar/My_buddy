import { z } from 'zod';

export const JobStatusSchema = z.enum(['queued', 'running', 'completed', 'dead']);
export type JobStatusDto = z.infer<typeof JobStatusSchema>;

export const DummyJobPayloadSchema = z
  .object({
    label: z.string().trim().min(1, 'Job label is required').max(120, 'Job label too long'),
    delayMs: z.number().int().min(0).max(30_000).default(500),
    shouldFailOnce: z.boolean().default(false),
  })
  .strict();

export type DummyJobPayload = z.infer<typeof DummyJobPayloadSchema>;

export const EnqueueDummyJobInputSchema = DummyJobPayloadSchema;
export type EnqueueDummyJobInput = z.input<typeof EnqueueDummyJobInputSchema>;

export const ListJobsInputSchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(25),
  })
  .strict();

export type ListJobsInput = z.input<typeof ListJobsInputSchema>;

export const JobRecordSchema = z
  .object({
    id: z.string(),
    type: z.string(),
    payloadJson: z.string(),
    status: JobStatusSchema,
    attempts: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    availableAt: z.number().int(),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.number().int().nullable(),
    lastError: z.string().nullable(),
    resultJson: z.string().nullable(),
    createdAt: z.number().int(),
    updatedAt: z.number().int(),
  })
  .strict();

export type JobRecord = z.infer<typeof JobRecordSchema>;

export const WorkerStateSchema = z.enum([
  'starting',
  'running',
  'paused_memory',
  'stopping',
  'stopped',
  'error',
]);
export type WorkerState = z.infer<typeof WorkerStateSchema>;

export const AppStatusSchema = z
  .object({
    appName: z.string(),
    appVersion: z.string(),
    startupMs: z.number().nonnegative(),
    platform: z.string(),
    workerState: WorkerStateSchema,
    workerPid: z.number().int().nullable(),
    memoryGuardPaused: z.boolean(),
    memoryGuardReason: z.string(),
    freeSystemMB: z.number().nonnegative(),
    totalSystemMB: z.number().positive(),
    mainRssMB: z.number().nonnegative(),
    workerRssMB: z.number().nonnegative(),
    dbPath: z.string(),
    appliedMigrations: z.array(z.string()),
  })
  .strict();

export type AppStatus = z.infer<typeof AppStatusSchema>;

export const MainToWorkerMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('init'),
      dbPath: z.string().min(1),
      pollIntervalMs: z.number().int().min(100).max(10_000).default(500),
      leaseDurationMs: z.number().int().min(1000).max(120_000).default(15_000),
    })
    .strict(),
  z.object({ type: z.literal('wake') }).strict(),
  z.object({ type: z.literal('shutdown') }).strict(),
]);

export type MainToWorkerMessage = z.infer<typeof MainToWorkerMessageSchema>;

export const WorkerToMainMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('ready'),
      pid: z.number().int(),
    })
    .strict(),
  z
    .object({
      type: z.literal('telemetry'),
      workerState: WorkerStateSchema,
      memoryGuardPaused: z.boolean(),
      memoryGuardReason: z.string(),
      freeSystemMB: z.number().nonnegative(),
      totalSystemMB: z.number().positive(),
      workerRssMB: z.number().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('job-updated'),
      jobId: z.string(),
      status: JobStatusSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('shutdown-ack'),
    })
    .strict(),
  z
    .object({
      type: z.literal('error'),
      message: z.string(),
    })
    .strict(),
]);

export type WorkerToMainMessage = z.infer<typeof WorkerToMainMessageSchema>;
