import { describe, expect, it } from 'vitest';
import { parseEnqueueDummyInput, parseListJobsInput } from '../../src/shared/ipc-validation';

describe('IPC payload Zod validation', () => {
  it('accepts valid enqueueDummy payload and applies defaults', () => {
    const parsed = parseEnqueueDummyInput({ label: 'Test job' });
    expect(parsed).toEqual({
      label: 'Test job',
      delayMs: 500,
      shouldFailOnce: false,
    });
  });

  it('rejects empty label, out-of-range delay, wrong types, and unknown fields', () => {
    expect(() => parseEnqueueDummyInput({ label: '   ' })).toThrow(/Invalid IPC payload/);
    expect(() => parseEnqueueDummyInput({ label: 'Valid', delayMs: -1 })).toThrow(
      /Invalid IPC payload/,
    );
    expect(() => parseEnqueueDummyInput({ label: 'Valid', delayMs: 999_999 })).toThrow(
      /Invalid IPC payload/,
    );
    expect(() => parseEnqueueDummyInput({ label: 123 })).toThrow(/Invalid IPC payload/);
    expect(() =>
      parseEnqueueDummyInput({ label: 'Valid', unexpectedProp: 'injected' }),
    ).toThrow(/Invalid IPC payload/);
    expect(() => parseEnqueueDummyInput(null)).toThrow(/Invalid IPC payload/);
  });

  it('validates listRecent input and defaults undefined to limit 25', () => {
    expect(parseListJobsInput(undefined)).toEqual({ limit: 25 });
    expect(parseListJobsInput({ limit: 10 })).toEqual({ limit: 10 });
    expect(() => parseListJobsInput({ limit: 0 })).toThrow(/Invalid IPC payload/);
    expect(() => parseListJobsInput({ limit: 101 })).toThrow(/Invalid IPC payload/);
    expect(() => parseListJobsInput({ limit: 10, extra: true })).toThrow(/Invalid IPC payload/);
  });
});
