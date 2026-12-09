import { ulid } from 'ulid';

/**
 * Generates a lexicographically sortable ULID identifier per Blueprint v2 conventions.
 */
export function newUlid(seedTimeMs?: number): string {
  return ulid(seedTimeMs);
}

/**
 * Returns the current (or provided) timestamp formatted as ISO-8601 UTC.
 */
export function nowIsoUtc(date: Date = new Date()): string {
  return date.toISOString();
}

/**
 * Returns UTC ISO bounds covering the user's local calendar day [00:00:00.000 .. 23:59:59.999].
 */
export function getLocalDayBoundsIso(now: Date = new Date()): {
  startIso: string;
  endIso: string;
} {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}
