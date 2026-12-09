import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  CampaignConfigSchema,
  SaveSearchPresetInputSchema,
  type SaveSearchPresetInput,
  type SearchPresetRecord,
} from '../../shared/schemas';
import type { SqliteDatabase } from '../client';

export type { SearchPresetRecord };

interface SearchPresetRow {
  id: string;
  name: string;
  prompt_text: string;
  config_json: string;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapPresetRow(row: SearchPresetRow): SearchPresetRecord {
  const parsed = CampaignConfigSchema.parse(JSON.parse(row.config_json));
  return {
    id: row.id,
    name: row.name,
    promptText: row.prompt_text,
    config: parsed,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SearchPresetRepository {
  constructor(private readonly db: SqliteDatabase) {}

  list(limit = 20): SearchPresetRecord[] {
    const safeLimit = Math.max(1, Math.min(50, limit));
    const rows = this.db
      .prepare<[number], SearchPresetRow>(
        `SELECT * FROM search_preset
         ORDER BY COALESCE(last_used_at, updated_at) DESC, created_at DESC
         LIMIT ?`,
      )
      .all(safeLimit);
    return rows.map(mapPresetRow);
  }

  save(input: SaveSearchPresetInput): SearchPresetRecord {
    const parsed = SaveSearchPresetInputSchema.parse(input);
    const id = newUlid();
    const now = nowIsoUtc();

    this.db
      .prepare(
        `INSERT INTO search_preset (id, name, prompt_text, config_json, last_used_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, parsed.name, parsed.promptText, JSON.stringify(parsed.config), now, now, now);

    const row = this.db
      .prepare<[string], SearchPresetRow>('SELECT * FROM search_preset WHERE id = ?')
      .get(id);
    if (!row) {
      throw new Error('Failed to save search preset');
    }
    return mapPresetRow(row);
  }

  touchUsed(id: string): void {
    const now = nowIsoUtc();
    this.db
      .prepare('UPDATE search_preset SET last_used_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id);
  }

  delete(id: string): boolean {
    const info = this.db.prepare('DELETE FROM search_preset WHERE id = ?').run(id);
    return info.changes > 0;
  }
}
