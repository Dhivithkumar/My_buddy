import { z } from 'zod';
import { nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../client';

export const GovernorSettingsSchema = z
  .object({
    nominatimContactEmail: z
      .string()
      .trim()
      .max(160)
      .refine((v) => v === '' || z.string().email().safeParse(v).success, 'Invalid contact email')
      .default(''),
    nominatimMinIntervalMs: z.number().int().min(1000).max(10_000).default(1000),
    overpassMinIntervalMs: z.number().int().min(5000).max(60_000).default(5000),
    overpassEndpoint: z
      .string()
      .trim()
      .url()
      .default('https://overpass-api.de/api/interpreter'),
    overpassFallbackEndpoint: z
      .string()
      .trim()
      .refine((v) => v === '' || z.string().url().safeParse(v).success, 'Invalid fallback URL')
      .default(''),
    requestTimeoutMs: z.number().int().min(5000).max(120_000).default(60_000),
  })
  .strict();

export type GovernorSettings = z.infer<typeof GovernorSettingsSchema>;
export type GovernorSettingsInput = z.input<typeof GovernorSettingsSchema>;

const GOVERNOR_KEY = 'governor';

export const DEFAULT_GOVERNOR_SETTINGS: GovernorSettings = GovernorSettingsSchema.parse({});

export class QuotaRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getGovernorSettings(): GovernorSettings {
    const row = this.db
      .prepare<[string], { value_json: string }>('SELECT value_json FROM setting WHERE key = ?')
      .get(GOVERNOR_KEY);

    if (!row) {
      return { ...DEFAULT_GOVERNOR_SETTINGS };
    }

    try {
      const parsed = GovernorSettingsSchema.safeParse(JSON.parse(row.value_json));
      return parsed.success ? parsed.data : { ...DEFAULT_GOVERNOR_SETTINGS };
    } catch {
      return { ...DEFAULT_GOVERNOR_SETTINGS };
    }
  }

  updateGovernorSettings(input: GovernorSettingsInput): GovernorSettings {
    const validated = GovernorSettingsSchema.parse(input);
    const now = nowIsoUtc();

    this.db
      .prepare(
        `INSERT INTO setting (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(GOVERNOR_KEY, JSON.stringify(validated), now);

    return validated;
  }

  incrementQuota(service: string, windowStart: string, delta = 1): number {
    this.db
      .prepare(
        `INSERT INTO quota_usage (service, window_start, count)
         VALUES (?, ?, ?)
         ON CONFLICT(service, window_start) DO UPDATE SET count = quota_usage.count + excluded.count`,
      )
      .run(service, windowStart, delta);

    const row = this.db
      .prepare<[string, string], { count: number }>(
        'SELECT count FROM quota_usage WHERE service = ? AND window_start = ?',
      )
      .get(service, windowStart);

    return row?.count ?? delta;
  }

  getQuotaCount(service: string, windowStart: string): number {
    const row = this.db
      .prepare<[string, string], { count: number }>(
        'SELECT count FROM quota_usage WHERE service = ? AND window_start = ?',
      )
      .get(service, windowStart);
    return row?.count ?? 0;
  }
}
