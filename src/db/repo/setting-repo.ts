import { nowIsoUtc } from '../../core/ids';
import {
  ProfileSettingsSchema,
  type ProfileSettings,
  type ProfileSettingsInput,
} from '../../shared/schemas';
import type { SqliteDatabase } from '../client';

const PROFILE_SETTING_KEY = 'profile';

interface SettingRow {
  key: string;
  value_json: string;
  updated_at: string;
}

export class SettingRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getProfile(): ProfileSettings | null {
    const row = this.db
      .prepare<[string], SettingRow>('SELECT * FROM setting WHERE key = ?')
      .get(PROFILE_SETTING_KEY);
    if (!row) {
      return null;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(row.value_json);
    } catch {
      throw new Error('Stored profile settings contain malformed JSON');
    }

    const result = ProfileSettingsSchema.safeParse(parsedJson);
    if (!result.success) {
      throw new Error('Stored profile settings do not match the expected schema');
    }
    return result.data;
  }

  updateProfile(input: ProfileSettingsInput): ProfileSettings {
    const validated = ProfileSettingsSchema.parse(input);
    const now = nowIsoUtc();
    const valueJson = JSON.stringify(validated);

    this.db
      .prepare(
        `INSERT INTO setting (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(PROFILE_SETTING_KEY, valueJson, now);

    return validated;
  }
}
