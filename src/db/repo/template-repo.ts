import {
  buildCampaignFromTemplate,
  validateCampaignReferences,
} from '../../core/campaigns/campaign-rules';
import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  CampaignConfigSchema,
  CreateCampaignFromTemplateInputSchema,
  CreateTemplateInputSchema,
  DuplicateTemplateInputSchema,
  UpdateTemplateInputSchema,
  type CampaignRecord,
  type CampaignTemplateRecord,
  type CategoryDefinition,
  type CreateCampaignFromTemplateInput,
  type CreateTemplateInput,
  type DuplicateTemplateInput,
  type PlaybookRecord,
  type ServiceRecord,
  type UpdateTemplateInput,
} from '../../shared/schemas';
import type { SqliteDatabase } from '../client';

interface TemplateRow {
  id: string;
  name: string;
  config_json: string;
  created_at: string;
  updated_at: string;
}

function mapTemplateRow(row: TemplateRow): CampaignTemplateRecord {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(row.config_json);
  } catch {
    throw new Error(`Template "${row.name}" contains malformed configuration JSON`);
  }

  const configResult = CampaignConfigSchema.safeParse(parsedJson);
  if (!configResult.success) {
    throw new Error(`Template "${row.name}" has an invalid campaign configuration`);
  }

  return {
    id: row.id,
    name: row.name,
    config: configResult.data,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class TemplateRepository {
  constructor(private readonly db: SqliteDatabase) {}

  list(): CampaignTemplateRecord[] {
    const rows = this.db
      .prepare<[], TemplateRow>(
        'SELECT * FROM campaign_template ORDER BY updated_at DESC, created_at DESC',
      )
      .all();
    return rows.map(mapTemplateRow);
  }

  getById(id: string): CampaignTemplateRecord | null {
    const row = this.db
      .prepare<[string], TemplateRow>('SELECT * FROM campaign_template WHERE id = ?')
      .get(id);
    return row ? mapTemplateRow(row) : null;
  }

  create(input: CreateTemplateInput): CampaignTemplateRecord {
    const parsed = CreateTemplateInputSchema.parse(input);
    const id = newUlid();
    const now = nowIsoUtc();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO campaign_template (id, name, config_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, parsed.name, JSON.stringify(parsed.config), now, now);

      const created = this.getById(id);
      if (!created) {
        throw new Error('Failed to load newly created template');
      }
      return created;
    });

    return tx.immediate();
  }

  rename(input: UpdateTemplateInput): CampaignTemplateRecord {
    const parsed = UpdateTemplateInputSchema.parse(input);
    const now = nowIsoUtc();

    const info = this.db
      .prepare('UPDATE campaign_template SET name = ?, updated_at = ? WHERE id = ?')
      .run(parsed.name, now, parsed.id);

    if (info.changes === 0) {
      throw new Error(`Template "${parsed.id}" not found`);
    }

    const updated = this.getById(parsed.id);
    if (!updated) {
      throw new Error(`Template "${parsed.id}" not found`);
    }
    return updated;
  }

  duplicate(input: DuplicateTemplateInput): CampaignTemplateRecord {
    const parsed = DuplicateTemplateInputSchema.parse(input);

    const tx = this.db.transaction(() => {
      const source = this.getById(parsed.id);
      if (!source) {
        throw new Error(`Template "${parsed.id}" not found`);
      }

      const id = newUlid();
      const now = nowIsoUtc();
      const nextName = parsed.name?.trim() || `${source.name} (Copy)`;

      this.db
        .prepare(
          `INSERT INTO campaign_template (id, name, config_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, nextName, JSON.stringify(source.config), now, now);

      const duplicated = this.getById(id);
      if (!duplicated) {
        throw new Error('Failed to load duplicated template');
      }
      return duplicated;
    });

    return tx.immediate();
  }

  delete(id: string): boolean {
    const info = this.db.prepare('DELETE FROM campaign_template WHERE id = ?').run(id);
    return info.changes > 0;
  }

  createCampaignFromTemplate(
    input: CreateCampaignFromTemplateInput,
    categories: readonly CategoryDefinition[],
    playbooks: readonly PlaybookRecord[],
    services: readonly ServiceRecord[],
  ): CampaignRecord {
    const parsed = CreateCampaignFromTemplateInputSchema.parse(input);

    const tx = this.db.transaction(() => {
      const template = this.getById(parsed.templateId);
      if (!template) {
        throw new Error(`Template "${parsed.templateId}" not found`);
      }

      const refErrors = validateCampaignReferences(
        template.config,
        categories,
        playbooks,
        services,
      );
      if (refErrors.length > 0) {
        throw new Error(`Template cannot be applied: ${refErrors.join('; ')}`);
      }

      const draft = buildCampaignFromTemplate(template, {
        newId: newUlid(),
        nowIso: nowIsoUtc(),
        campaignName: parsed.campaignName,
      });

      this.db
        .prepare(
          `INSERT INTO campaign (id, name, config_json, status, created_at, updated_at)
           VALUES (?, ?, ?, 'draft', ?, ?)`,
        )
        .run(
          draft.id,
          draft.name,
          JSON.stringify(draft.config),
          draft.createdAt,
          draft.updatedAt,
        );

      return draft;
    });

    return tx.immediate();
  }
}
