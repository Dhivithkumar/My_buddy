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
