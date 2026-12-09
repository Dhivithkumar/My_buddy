import { validatePlaybookReferences } from '../../core/catalog/playbook-loader';
import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  PlaybookRulesSchema,
  type CategoryDefinition,
  type PlaybookRecord,
  type PlaybookRules,
  type ServiceRecord,
} from '../../shared/schemas';
import type { SqliteDatabase } from '../client';

interface PlaybookRow {
  id: string;
  category_code: string;
  version: number;
  rules_json: string;
  created_at: string;
  updated_at: string;
}

function hydratePlaybookRow(
  row: PlaybookRow,
  categories: readonly CategoryDefinition[],
  services: readonly ServiceRecord[],
): PlaybookRecord {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(row.rules_json);
  } catch {
    throw new Error(`Stored playbook "${row.category_code}" contains malformed JSON`);
  }

  const schemaResult = PlaybookRulesSchema.safeParse(parsedJson);
  if (!schemaResult.success) {
    const issue = schemaResult.error.issues[0];
    throw new Error(
      `Stored playbook "${row.category_code}" is invalid: ${issue?.message ?? 'schema error'}`,
    );
  }

  const validationErrors = validatePlaybookReferences(
    schemaResult.data,
    categories,
    services,
    row.category_code,
  );

  return {
    id: row.id,
    categoryCode: row.category_code,
    version: row.version,
    rules: schemaResult.data,
    validationErrors,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class PlaybookRepository {
  constructor(private readonly db: SqliteDatabase) {}

  seedDefaultsIfMissing(defaults: readonly PlaybookRules[]): void {
    const tx = this.db.transaction(() => {
      const existingStmt = this.db.prepare<
        [string],
        { id: string; version: number; created_at: string; updated_at: string }
      >('SELECT id, version, created_at, updated_at FROM playbook WHERE category_code = ?');
      const insertStmt = this.db.prepare(
        `INSERT INTO playbook (id, category_code, version, rules_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const upgradeStmt = this.db.prepare(
        `UPDATE playbook SET version = ?, rules_json = ? WHERE id = ?`,
      );

      for (const item of defaults) {
        const validated = PlaybookRulesSchema.parse(item);
        const existing = existingStmt.get(validated.categoryCode);
        if (existing) {
          // Safely upgrade untouched seeded playbooks when default version advances
          if (
            validated.version > existing.version &&
            existing.created_at === existing.updated_at
          ) {
            upgradeStmt.run(validated.version, JSON.stringify(validated), existing.id);
          }
          continue;
        }
        const now = nowIsoUtc();
        insertStmt.run(
          newUlid(),
          validated.categoryCode,
          validated.version,
          JSON.stringify(validated),
          now,
          now,
        );
      }
    });

    tx.immediate();
  }

  list(
    categories: readonly CategoryDefinition[],
    services: readonly ServiceRecord[],
  ): PlaybookRecord[] {
    const rows = this.db
      .prepare<[], PlaybookRow>('SELECT * FROM playbook ORDER BY category_code ASC')
      .all();
    return rows.map((row) => hydratePlaybookRow(row, categories, services));
  }

  getByCategoryCode(
    categoryCode: string,
    categories: readonly CategoryDefinition[],
    services: readonly ServiceRecord[],
  ): PlaybookRecord | null {
    const row = this.db
      .prepare<[string], PlaybookRow>('SELECT * FROM playbook WHERE category_code = ?')
      .get(categoryCode);
    return row ? hydratePlaybookRow(row, categories, services) : null;
  }

  upsert(
    categoryCode: string,
    rules: PlaybookRules,
    categories: readonly CategoryDefinition[],
    services: readonly ServiceRecord[],
  ): PlaybookRecord {
    const parsed = PlaybookRulesSchema.parse(rules);
    const refErrors = validatePlaybookReferences(parsed, categories, services, categoryCode);
    if (refErrors.length > 0) {
      throw new Error(refErrors.join('; '));
    }

    const now = nowIsoUtc();
    const rulesJson = JSON.stringify(parsed);

    const tx = this.db.transaction(() => {
      const existing = this.db
        .prepare<[string], PlaybookRow>('SELECT * FROM playbook WHERE category_code = ?')
        .get(categoryCode);

      if (existing) {
        this.db
          .prepare(
            `UPDATE playbook
             SET version = ?, rules_json = ?, updated_at = ?
             WHERE category_code = ?`,
          )
          .run(parsed.version, rulesJson, now, categoryCode);
      } else {
        this.db
          .prepare(
            `INSERT INTO playbook (id, category_code, version, rules_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(newUlid(), categoryCode, parsed.version, rulesJson, now, now);
      }

      const saved = this.getByCategoryCode(categoryCode, categories, services);
      if (!saved) {
        throw new Error(`Failed to reload playbook "${categoryCode}"`);
      }
      return saved;
    });

    return tx.immediate();
  }
}
