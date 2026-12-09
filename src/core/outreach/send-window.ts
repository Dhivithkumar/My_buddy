import tzLookup from 'tz-lookup';

export interface RecipientTimezoneResolution {
  ianaTimezone: string | null;
  confidence: 'high' | 'unknown';
  source: 'tz_lookup' | 'unknown';
  reason: string | null;
}

export interface SendWindowBounds {
  ianaTimezone: string;
  localDate: string;
  inWindowNow: boolean;
  windowStartUtc: string;
  windowEndUtc: string;
}

const SEND_WINDOW_START_HOUR = 9;
const SEND_WINDOW_START_MINUTE = 30;
const SEND_WINDOW_END_HOUR = 11;
const SEND_WINDOW_END_MINUTE = 30;

export function isValidIanaTimezone(timeZone: string | null | undefined): timeZone is string {
  if (!timeZone || !timeZone.trim()) {
    return false;
  }
  const candidate = timeZone.trim();
  if (candidate.startsWith('Etc/') || candidate === 'UTC' || candidate === 'GMT') {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return true;
  } catch {
    return false;
  }
}

/**
 * Deterministic coordinate-to-IANA lookup via `tz-lookup`.
 * Never guesses from user's system timezone, country code, or email TLD.
 */
export function resolveRecipientTimezone(input: {
  lat: number | null | undefined;
  lon: number | null | undefined;
}): RecipientTimezoneResolution {
  const { lat, lon } = input;
  if (
    typeof lat !== 'number' ||
    typeof lon !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon)
  ) {
    return {
      ianaTimezone: null,
      confidence: 'unknown',
      source: 'unknown',
      reason: 'Missing or non-finite business coordinates; recipient timezone held as unknown.',
    };
  }

  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return {
      ianaTimezone: null,
      confidence: 'unknown',
      source: 'unknown',
      reason: 'Business coordinates are out of geographic range; recipient timezone held as unknown.',
    };
  }

  if (Math.abs(lat) < 0.0001 && Math.abs(lon) < 0.0001) {
    return {
      ianaTimezone: null,
      confidence: 'unknown',
      source: 'unknown',
      reason: 'Placeholder (0, 0) coordinates cannot determine recipient timezone.',
    };
  }

  try {
    const resolved = tzLookup(lat, lon);
    if (!isValidIanaTimezone(resolved)) {
      return {
        ianaTimezone: null,
        confidence: 'unknown',
        source: 'unknown',
        reason: `Coordinate lookup returned ambiguous or non-local zone "${String(resolved)}".`,
      };
    }

    return {
      ianaTimezone: resolved,
      confidence: 'high',
      source: 'tz_lookup',
      reason: null,
    };
  } catch {
    return {
      ianaTimezone: null,
      confidence: 'unknown',
      source: 'unknown',
      reason: 'Coordinate lookup failed; recipient timezone held for manual review.',
    };
  }
}

interface WallDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getWallDateTimeParts(epochMs: number, timeZone: string): WallDateTimeParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(new Date(epochMs));
  const map = new Map<string, number>();
  for (const part of parts) {
    if (part.type !== 'literal') {
      map.set(part.type, Number.parseInt(part.value, 10));
    }
  }

  return {
    year: map.get('year') ?? 1970,
    month: map.get('month') ?? 1,
    day: map.get('day') ?? 1,
    hour: (map.get('hour') ?? 0) % 24,
    minute: map.get('minute') ?? 0,
    second: map.get('second') ?? 0,
  };
}

/**
 * Converts a local calendar date & wall clock time in `timeZone` into exact UTC epoch milliseconds
 * handling standard, half-hour, and DST offsets via iterative ICU convergence.
 */
export function localWallTimeToUtcMs(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetAsUtc;

  for (let i = 0; i < 4; i++) {
    const observed = getWallDateTimeParts(guess, timeZone);
    const observedAsUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
      0,
    );
    const diff = targetAsUtc - observedAsUtc;
    if (diff === 0) {
      return guess;
    }
    guess += diff;
  }

  return guess;
}

function addCalendarDay(year: number, month: number, day: number): { year: number; month: number; day: number } {
  const dt = new Date(Date.UTC(year, month - 1, day + 1));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

function formatDateYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Computes the active or next 09:30–11:30 recipient-local-time send window in UTC.
 * If today's recipient window already ended, rolls automatically to tomorrow's window.
 */
export function computeSendWindowBounds(ianaTimezone: string, nowIso: string): SendWindowBounds {
  if (!isValidIanaTimezone(ianaTimezone)) {
    throw new Error(`Invalid IANA timezone for send window calculation: "${ianaTimezone}"`);
  }

  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) {
    throw new Error(`Invalid UTC ISO timestamp: "${nowIso}"`);
  }

  const nowLocal = getWallDateTimeParts(nowMs, ianaTimezone);
  const startTodayMs = localWallTimeToUtcMs(
    ianaTimezone,
    nowLocal.year,
    nowLocal.month,
    nowLocal.day,
    SEND_WINDOW_START_HOUR,
    SEND_WINDOW_START_MINUTE,
  );
  const endTodayMs = localWallTimeToUtcMs(
    ianaTimezone,
    nowLocal.year,
    nowLocal.month,
    nowLocal.day,
    SEND_WINDOW_END_HOUR,
    SEND_WINDOW_END_MINUTE,
  );

  if (nowMs <= endTodayMs) {
    return {
      ianaTimezone,
      localDate: formatDateYmd(nowLocal.year, nowLocal.month, nowLocal.day),
      inWindowNow: nowMs >= startTodayMs,
      windowStartUtc: new Date(startTodayMs).toISOString(),
      windowEndUtc: new Date(endTodayMs).toISOString(),
    };
  }

  const tomorrow = addCalendarDay(nowLocal.year, nowLocal.month, nowLocal.day);
  const startTomorrowMs = localWallTimeToUtcMs(
    ianaTimezone,
    tomorrow.year,
    tomorrow.month,
    tomorrow.day,
    SEND_WINDOW_START_HOUR,
    SEND_WINDOW_START_MINUTE,
  );
  const endTomorrowMs = localWallTimeToUtcMs(
    ianaTimezone,
    tomorrow.year,
    tomorrow.month,
    tomorrow.day,
    SEND_WINDOW_END_HOUR,
    SEND_WINDOW_END_MINUTE,
  );

  return {
    ianaTimezone,
    localDate: formatDateYmd(tomorrow.year, tomorrow.month, tomorrow.day),
    inWindowNow: false,
    windowStartUtc: new Date(startTomorrowMs).toISOString(),
    windowEndUtc: new Date(endTomorrowMs).toISOString(),
  };
}

/**
 * Verifies an instant falls strictly inside the recipient-local 09:30–11:30 window.
 */
export function isInstantInsideRecipientSendWindow(ianaTimezone: string, nowIso: string): boolean {
  if (!isValidIanaTimezone(ianaTimezone)) {
    return false;
  }
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) {
    return false;
  }
  const wall = getWallDateTimeParts(nowMs, ianaTimezone);
  const totalSeconds = wall.hour * 3600 + wall.minute * 60 + wall.second;
  return totalSeconds >= 9 * 3600 + 30 * 60 && totalSeconds <= 11 * 3600 + 30 * 60;
}
