export const DAILY_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const MIN_BACKUP_HEADROOM_BYTES = 64 * 1024 * 1024; // 64 MB safety headroom

export function formatBackupFilename(timestampIso: string, uniqueSuffix: string): string {
  const cleanDate = timestampIso
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')
    .replace('T', '-');
  const safeSuffix = uniqueSuffix.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12);
  return `my-buddy-backup-${cleanDate}-${safeSuffix}.sqlite`;
}

export function formatSafetyBackupFilename(timestampIso: string, uniqueSuffix: string): string {
  const cleanDate = timestampIso
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')
    .replace('T', '-');
  const safeSuffix = uniqueSuffix.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12);
  return `pre-restore-safety-${cleanDate}-${safeSuffix}.sqlite`;
}

export function computeRequiredBackupFreeBytes(dbSizeBytes: number, walSizeBytes: number): number {
  const estimatedOutput = Math.max(1024 * 1024, Math.ceil((dbSizeBytes + walSizeBytes) * 2.5));
  return Math.max(MIN_BACKUP_HEADROOM_BYTES, estimatedOutput);
}

export function isDailyBackupDue(lastBackupAtIso: string | null, nowIso: string): boolean {
  if (!lastBackupAtIso) {
    return true;
  }
  const lastMs = Date.parse(lastBackupAtIso);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(lastMs) || !Number.isFinite(nowMs)) {
    return true;
  }
  return nowMs - lastMs >= DAILY_BACKUP_INTERVAL_MS;
}

export const REQUIRED_BACKUP_TABLES: readonly string[] = [
  'schema_migrations',
  'business',
  'evidence',
  'contact_point',
  'draft',
  'message',
  'audit_log',
] as const;
