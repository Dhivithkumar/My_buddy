import {
  buildDuplicatedCampaign,
  validateCampaignReferences,
} from '../../core/campaigns/campaign-rules';
import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  CampaignConfigSchema,
  CreateCampaignInputSchema,
  DuplicateCampaignInputSchema,
  UpdateCampaignInputSchema,
  type CampaignRecord,
  type CampaignStatus,
  type CategoryDefinition,
  type CreateCampaignInput,
  type DuplicateCampaignInput,
  type PlaybookRecord,
  type ServiceRecord,
  type UpdateCampaignInput,
} from '../../shared/schemas';
import type { SqliteDatabase } from '../client';

interface CampaignRow {
  id: string;
  name: string;
  config_json: string;
  status: CampaignStatus;
  search_prompt?: string | null;
  goal_qualified_count?: number | null;
  pipeline_mode?: string | null;
  created_at: string;
  updated_at: string;
}

function mapCampaignRow(row: CampaignRow): CampaignRecord {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(row.config_json);
  } catch {
    throw new Error(`Campaign "${row.name}" has malformed configuration JSON`);
  }

  const configResult = CampaignConfigSchema.safeParse(parsedJson);
  if (!configResult.success) {
    throw new Error(`Campaign "${row.name}" has invalid stored configuration`);
  }

  return {
    id: row.id,
    name: row.name,
    config: configResult.data,
    status: row.status,
    searchPrompt: row.search_prompt ?? null,
    goalQualifiedCount: row.goal_qualified_count ?? null,
    pipelineMode: row.pipeline_mode === 'full_pipeline' ? 'full_pipeline' : 'discovery_only',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class CampaignRepository {
  constructor(private readonly db: SqliteDatabase) {}

  list(): CampaignRecord[] {
    const rows = this.db
      .prepare<[], CampaignRow>('SELECT * FROM campaign ORDER BY updated_at DESC, created_at DESC')
      .all();
    return rows.map(mapCampaignRow);
  }

  getById(id: string): CampaignRecord | null {
    const row = this.db
      .prepare<[string], CampaignRow>('SELECT * FROM campaign WHERE id = ?')
      .get(id);
    return row ? mapCampaignRow(row) : null;
  }

  create(
    input: CreateCampaignInput,
    categories: readonly CategoryDefinition[],
    playbooks: readonly PlaybookRecord[],
    services: readonly ServiceRecord[],
  ): CampaignRecord {
    const parsed = CreateCampaignInputSchema.parse(input);
    const refErrors = validateCampaignReferences(parsed.config, categories, playbooks, services);
    if (refErrors.length > 0) {
      throw new Error(refErrors.join('; '));
    }

    const id = newUlid();
    const now = nowIsoUtc();
    const configJson = JSON.stringify(parsed.config);

    const tx = this.db.transaction(() => {
      const pipelineMode = parsed.pipelineMode ?? 'discovery_only';
      const goalQualifiedCount =
        parsed.goalQualifiedCount ?? (pipelineMode === 'full_pipeline' ? parsed.config.targetCount : null);
      this.db
        .prepare(
          `INSERT INTO campaign (
            id, name, config_json, status, search_prompt, goal_qualified_count, pipeline_mode, created_at, updated_at
          ) VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          parsed.name,
          configJson,
          parsed.searchPrompt ?? null,
          goalQualifiedCount,
          pipelineMode,
          now,
          now,
        );

      const created = this.getById(id);
      if (!created) {
        throw new Error('Failed to load newly created campaign');
      }
      return created;
    });

    return tx.immediate();
  }

  update(
    input: UpdateCampaignInput,
    categories: readonly CategoryDefinition[],
    playbooks: readonly PlaybookRecord[],
    services: readonly ServiceRecord[],
  ): CampaignRecord {
    const parsed = UpdateCampaignInputSchema.parse(input);
    const refErrors = validateCampaignReferences(parsed.config, categories, playbooks, services);
    if (refErrors.length > 0) {
      throw new Error(refErrors.join('; '));
    }

    const now = nowIsoUtc();
    const configJson = JSON.stringify(parsed.config);

    const tx = this.db.transaction(() => {
      const existing = this.getById(parsed.id);
      if (!existing) {
        throw new Error(`Campaign "${parsed.id}" not found`);
      }
      if (existing.status !== 'draft') {
        throw new Error(`Only draft campaigns can be edited (current status: ${existing.status})`);
      }

      const pipelineMode = parsed.pipelineMode ?? existing.pipelineMode ?? 'discovery_only';
      const goalQualifiedCount =
        parsed.goalQualifiedCount !== undefined
          ? parsed.goalQualifiedCount
          : existing.goalQualifiedCount ?? null;
      const searchPrompt =
        parsed.searchPrompt !== undefined ? parsed.searchPrompt : existing.searchPrompt ?? null;

      this.db
        .prepare(
          `UPDATE campaign
           SET name = ?, config_json = ?, search_prompt = ?, goal_qualified_count = ?, pipeline_mode = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(parsed.name, configJson, searchPrompt, goalQualifiedCount, pipelineMode, now, parsed.id);

      const updated = this.getById(parsed.id);
      if (!updated) {
        throw new Error(`Campaign "${parsed.id}" not found after update`);
      }
      return updated;
    });

    return tx.immediate();
  }

  duplicate(input: DuplicateCampaignInput): CampaignRecord {
    const parsed = DuplicateCampaignInputSchema.parse(input);

    const tx = this.db.transaction(() => {
      const source = this.getById(parsed.id);
      if (!source) {
        throw new Error(`Campaign "${parsed.id}" not found`);
      }

      const duplicateRecord = buildDuplicatedCampaign(source, {
        newId: newUlid(),
        nowIso: nowIsoUtc(),
        name: parsed.name,
      });

      this.db
        .prepare(
          `INSERT INTO campaign (id, name, config_json, status, created_at, updated_at)
           VALUES (?, ?, ?, 'draft', ?, ?)`,
        )
        .run(
          duplicateRecord.id,
          duplicateRecord.name,
          JSON.stringify(duplicateRecord.config),
          duplicateRecord.createdAt,
          duplicateRecord.updatedAt,
        );

      const saved = this.getById(duplicateRecord.id);
      if (!saved) {
        throw new Error('Failed to load duplicated campaign');
      }
      return saved;
    });

    return tx.immediate();
  }

  delete(id: string): boolean {
    const info = this.db.prepare('DELETE FROM campaign WHERE id = ?').run(id);
    return info.changes > 0;
  }
}
