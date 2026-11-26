import { DummyJobPayloadSchema, type JobRecord } from '../../shared/schemas';

export interface DummyJobResult {
  processedLabel: string;
  attempt: number;
  completedAt: number;
}

function delayWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Job aborted due to worker shutdown'));
      return;
    }

    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Job aborted due to worker shutdown'));
    };

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function executeDummyJob(
  job: JobRecord,
  signal: AbortSignal,
): Promise<DummyJobResult> {
  const parsedJson: unknown = JSON.parse(job.payloadJson);
  const payload = DummyJobPayloadSchema.parse(parsedJson);

  await delayWithAbort(payload.delayMs, signal);

  if (payload.shouldFailOnce && job.attempts === 1) {
    throw new Error('Simulated transient failure on attempt 1');
  }

  return {
    processedLabel: payload.label,
    attempt: job.attempts,
    completedAt: Date.now(),
  };
}
