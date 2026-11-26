import {
  EnqueueDummyJobInputSchema,
  ListJobsInputSchema,
  type DummyJobPayload,
  type ListJobsInput,
} from './schemas';

export function parseEnqueueDummyInput(rawInput: unknown): DummyJobPayload {
  const result = EnqueueDummyJobInputSchema.safeParse(rawInput);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(
      `Invalid IPC payload for enqueueDummy: ${issue?.path.join('.') || 'root'} ${issue?.message ?? 'validation failed'}`,
    );
  }
  return result.data;
}

export function parseListJobsInput(rawInput: unknown): Required<ListJobsInput> {
  if (rawInput === undefined) {
    return { limit: 25 };
  }
  const result = ListJobsInputSchema.safeParse(rawInput);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(
      `Invalid IPC payload for listRecent: ${issue?.path.join('.') || 'root'} ${issue?.message ?? 'validation failed'}`,
    );
  }
  return result.data;
}
