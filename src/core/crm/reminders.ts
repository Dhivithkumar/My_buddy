import type { CrmReminderBucket, CrmReminderRecord } from './types';

export function normalizeUtcIsoTimestamp(rawDateInput: string): string {
  const trimmed = rawDateInput.trim();
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new Error('Invalid reminder date/time.');
  }
  return new Date(parsed).toISOString();
}

export interface LocalDayWindow {
  startOfDayMs: number;
  endOfDayMs: number;
}

/**
 * Computes start/end timestamps of the calendar day in the caller's local timezone
 * without mutating stored UTC ISO instants.
 */
export function getLocalDayWindow(now: Date = new Date()): LocalDayWindow {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  return {
    startOfDayMs: start.getTime(),
    endOfDayMs: end.getTime(),
  };
}

export function classifyReminderBucket(
  dueAtIso: string,
  status: CrmReminderRecord['status'],
  dayWindow: LocalDayWindow,
): CrmReminderBucket {
  if (status === 'completed') {
    return 'completed';
  }
  if (status === 'cancelled') {
    return 'cancelled';
  }
  const dueMs = Date.parse(dueAtIso);
  if (!Number.isFinite(dueMs)) {
    return 'upcoming';
  }
  if (dueMs < dayWindow.startOfDayMs) {
    return 'overdue';
  }
  if (dueMs <= dayWindow.endOfDayMs) {
    return 'due_today';
  }
  return 'upcoming';
}

export function partitionRemindersForToday<T extends { dueAt: string; status: CrmReminderRecord['status'] }>(
  items: readonly T[],
  now: Date = new Date(),
): {
  overdue: T[];
  dueToday: T[];
  upcoming: T[];
  dueCount: number;
} {
  const dayWindow = getLocalDayWindow(now);
  const overdue: T[] = [];
  const dueToday: T[] = [];
  const upcoming: T[] = [];

  for (const item of items) {
    const bucket = classifyReminderBucket(item.dueAt, item.status, dayWindow);
    if (bucket === 'overdue') {
      overdue.push(item);
    } else if (bucket === 'due_today') {
      dueToday.push(item);
    } else if (bucket === 'upcoming') {
      upcoming.push(item);
    }
  }

  return {
    overdue,
    dueToday,
    upcoming,
    dueCount: overdue.length + dueToday.length,
  };
}

export function buildReminderDedupeKey(
  businessId: string,
  dueAtIso: string,
  note: string | null,
  clientRequestId?: string | null,
): string {
  if (clientRequestId && clientRequestId.trim()) {
    return `rem_req:${businessId}:${clientRequestId.trim()}`;
  }
  const minuteSlice = dueAtIso.slice(0, 16);
  const normNote = (note ?? '').trim().toLowerCase().slice(0, 80);
  return `rem_slot:${businessId}:${minuteSlice}:${normNote}`;
}
