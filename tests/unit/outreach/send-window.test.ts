import { describe, expect, it } from 'vitest';
import {
  computeSendWindowBounds,
  isInstantInsideRecipientSendWindow,
  resolveRecipientTimezone,
} from '../../../src/core/outreach/send-window';
import { OutreachLimitsUpdateInputSchema } from '../../../src/shared/schemas';

describe('Phase 6b Coordinate Timezone Resolution, DST 09:30–11:30 Window & 20/Day Cap', () => {
  it('resolves valid lat/lon deterministically and returns unknown when coordinates are missing or invalid', () => {
    const bengaluru = resolveRecipientTimezone({ lat: 12.9716, lon: 77.5946 });
    expect(bengaluru.confidence).toBe('high');
    expect(bengaluru.ianaTimezone).toBe('Asia/Kolkata');

    const nyc = resolveRecipientTimezone({ lat: 40.7128, lon: -74.006 });
    expect(nyc.confidence).toBe('high');
    expect(nyc.ianaTimezone).toBe('America/New_York');

    const london = resolveRecipientTimezone({ lat: 51.5074, lon: -0.1278 });
    expect(london.confidence).toBe('high');
    expect(london.ianaTimezone).toBe('Europe/London');

    // Decision 1: missing coordinates must NEVER guess
    const missing = resolveRecipientTimezone({ lat: null, lon: null });
    expect(missing.confidence).toBe('unknown');
    expect(missing.ianaTimezone).toBeNull();

    const placeholder = resolveRecipientTimezone({ lat: 0, lon: 0 });
    expect(placeholder.confidence).toBe('unknown');
    expect(placeholder.ianaTimezone).toBeNull();

    const outOfRange = resolveRecipientTimezone({ lat: 200, lon: 500 });
    expect(outOfRange.confidence).toBe('unknown');
  });

  it('computes accurate UTC bounds across half-hour zones & DST transitions and rolls past-window sends forward', () => {
    // Asia/Kolkata (+05:30): 09:30–11:30 IST = 04:00–06:00 UTC
    const beforeIst = computeSendWindowBounds('Asia/Kolkata', '2026-11-27T03:30:00.000Z');
    expect(beforeIst.inWindowNow).toBe(false);
    expect(beforeIst.windowStartUtc).toBe('2026-11-27T04:00:00.000Z');
    expect(beforeIst.windowEndUtc).toBe('2026-11-27T06:00:00.000Z');

    const insideIst = computeSendWindowBounds('Asia/Kolkata', '2026-11-27T05:00:00.000Z');
    expect(insideIst.inWindowNow).toBe(true);
    expect(isInstantInsideRecipientSendWindow('Asia/Kolkata', '2026-11-27T05:00:00.000Z')).toBe(true);
    expect(isInstantInsideRecipientSendWindow('Asia/Kolkata', '2026-11-27T06:05:00.000Z')).toBe(false);

    // After 11:30 IST rolls to next day
    const afterIst = computeSendWindowBounds('Asia/Kolkata', '2026-11-27T07:00:00.000Z');
    expect(afterIst.inWindowNow).toBe(false);
    expect(afterIst.windowStartUtc).toBe('2026-11-28T04:00:00.000Z');

    // America/New_York EDT (summer, UTC-4): 09:30–11:30 EDT = 13:30–15:30 UTC
    const summerNy = computeSendWindowBounds('America/New_York', '2026-07-15T12:00:00.000Z');
    expect(summerNy.windowStartUtc).toBe('2026-07-15T13:30:00.000Z');
    expect(summerNy.windowEndUtc).toBe('2026-07-15T15:30:00.000Z');

    // America/New_York EST (winter, UTC-5): 09:30–11:30 EST = 14:30–16:30 UTC
    const winterNy = computeSendWindowBounds('America/New_York', '2026-11-27T12:00:00.000Z');
    expect(winterNy.windowStartUtc).toBe('2026-11-27T14:30:00.000Z');
    expect(winterNy.windowEndUtc).toBe('2026-11-27T16:30:00.000Z');
  });

  it('caps OutreachLimitsUpdateInputSchema dailySendCap strictly at 20 emails/day', () => {
    expect(
      OutreachLimitsUpdateInputSchema.parse({
        dailySendCap: 20,
        minSendIntervalSeconds: 120,
        allowedCountries: ['IN'],
      }).dailySendCap,
    ).toBe(20);

    expect(() =>
      OutreachLimitsUpdateInputSchema.parse({
        dailySendCap: 25,
        minSendIntervalSeconds: 120,
        allowedCountries: ['IN'],
      }),
    ).toThrow();
  });
});
