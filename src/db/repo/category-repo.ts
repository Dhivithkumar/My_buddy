import { resolveCategoryForNichePhrase, slugifyCategoryCode } from '../../core/discovery/category-resolver';
import { nowIsoUtc } from '../../core/ids';
import type { ExtendedCategoryRecord, SourceHealthRecord } from '../../shared/types';
import type { SqliteDatabase } from '../client';

export type { ExtendedCategoryRecord, SourceHealthRecord };

interface CategoryRow {
  code: string;
  name: string;
  description: string;
  source: 'built_in' | 'custom';
  osm_tags_json: string;
  overture_terms_json: string;
  fsq_terms_json: string;
  wikidata_terms_json: string;
  active: number;
  created_at: string;
  updated_at: string;
}

interface SourceHealthRow {
  source_code: string;
  display_name: string;
  enabled: number;
  status: SourceHealthRecord['status'];
  licence_label: string;
  last_checked_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  updated_at: string;
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function mapCategoryRow(row: CategoryRow): ExtendedCategoryRecord {
  return {
    code: row.code,
    name: row.name,
    description: row.description,
    source: row.source,
    osmTags: parseJsonStringArray(row.osm_tags_json),
    overtureTerms: parseJsonStringArray(row.overture_terms_json),
    fsqTerms: parseJsonStringArray(row.fsq_terms_json),
    wikidataTerms: parseJsonStringArray(row.wikidata_terms_json),
    active: row.active === 1,
  };
}

export class CategoryRepository {
  constructor(private readonly db: SqliteDatabase) {}

  listAll(): ExtendedCategoryRecord[] {
    const rows = this.db
      .prepare<[], CategoryRow>(
        `SELECT * FROM category ORDER BY CASE source WHEN 'built_in' THEN 0 ELSE 1 END, name ASC`,
      )
      .all();
    return rows.map(mapCategoryRow);
  }

  getByCode(code: string): ExtendedCategoryRecord | null {
    const normalized = slugifyCategoryCode(code);
    const row = this.db
      .prepare<[string, string], CategoryRow>('SELECT * FROM category WHERE code = ? OR code = ? LIMIT 1')
      .get(code.trim().toLowerCase(), normalized);
    return row ? mapCategoryRow(row) : null;
  }

  createCustomCategory(input: {
    name: string;
    osmTags?: string[];
    overtureTerms?: string[];
    fsqTerms?: string[];
    wikidataTerms?: string[];
  }): ExtendedCategoryRecord {
    const spec = resolveCategoryForNichePhrase(input.name);
    const existing = this.getByCode(spec.code);
    if (existing) {
      return existing;
    }

    const now = nowIsoUtc();
    const osmTags = input.osmTags && input.osmTags.length > 0 ? input.osmTags : spec.osmTags;
    const overtureTerms =
      input.overtureTerms && input.overtureTerms.length > 0
        ? input.overtureTerms
        : spec.overtureTerms;
    const fsqTerms = input.fsqTerms && input.fsqTerms.length > 0 ? input.fsqTerms : spec.fsqTerms;
    const wikidataTerms =
      input.wikidataTerms && input.wikidataTerms.length > 0
        ? input.wikidataTerms
        : spec.wikidataTerms;

    this.db
      .prepare(
        `INSERT INTO category (
          code, name, description, source, osm_tags_json, overture_terms_json, fsq_terms_json, wikidata_terms_json, active, created_at, updated_at
        ) VALUES (?, ?, ?, 'custom', ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        spec.code,
        input.name.trim() || spec.name,
        spec.description,
        JSON.stringify(osmTags),
        JSON.stringify(overtureTerms),
        JSON.stringify(fsqTerms),
        JSON.stringify(wikidataTerms),
        now,
        now,
      );

    return this.getByCode(spec.code)!;
  }

  findOrCreateCustomNiche(rawPhrase: string): ExtendedCategoryRecord {
    const spec = resolveCategoryForNichePhrase(rawPhrase);
    const existing = this.getByCode(spec.code);
    if (existing) {
      return existing;
    }
    return this.createCustomCategory({
      name: spec.name,
      osmTags: spec.osmTags,
      overtureTerms: spec.overtureTerms,
      fsqTerms: spec.fsqTerms,
      wikidataTerms: spec.wikidataTerms,
    });
  }

  listSourceHealth(): SourceHealthRecord[] {
    const rows = this.db
      .prepare<[], SourceHealthRow>('SELECT * FROM source_health ORDER BY source_code ASC')
      .all();
    return rows.map((r) => ({
      sourceCode: r.source_code,
      displayName: r.display_name,
      enabled: r.enabled === 1,
      status: r.status,
      licenceLabel: r.licence_label,
      lastCheckedAt: r.last_checked_at,
      lastSuccessAt: r.last_success_at,
      lastError: r.last_error,
      updatedAt: r.updated_at,
    }));
  }

  setSourceEnabled(sourceCode: string, enabled: boolean): SourceHealthRecord | null {
    const now = nowIsoUtc();
    const status = enabled ? 'unknown' : 'disabled';
    this.db
      .prepare(
        'UPDATE source_health SET enabled = ?, status = ?, updated_at = ? WHERE source_code = ?',
      )
      .run(enabled ? 1 : 0, status, now, sourceCode);
    const row = this.db
      .prepare<[string], SourceHealthRow>('SELECT * FROM source_health WHERE source_code = ?')
      .get(sourceCode);
    if (!row) return null;
    return {
      sourceCode: row.source_code,
      displayName: row.display_name,
      enabled: row.enabled === 1,
      status: row.status,
      licenceLabel: row.licence_label,
      lastCheckedAt: row.last_checked_at,
      lastSuccessAt: row.last_success_at,
      lastError: row.last_error,
      updatedAt: row.updated_at,
    };
  }

  recordSourceCheck(
    sourceCode: string,
    outcome: { status: SourceHealthRecord['status']; errorMessage?: string | null },
  ): void {
    const now = nowIsoUtc();
    const isSuccess = outcome.status === 'healthy';
    this.db
      .prepare(
        `UPDATE source_health
         SET status = ?,
             last_checked_at = ?,
             last_success_at = CASE WHEN ? = 1 THEN ? ELSE last_success_at END,
             last_error = ?,
             updated_at = ?
         WHERE source_code = ?`,
      )
      .run(
        outcome.status,
        now,
        isSuccess ? 1 : 0,
        now,
        outcome.errorMessage ?? null,
        now,
        sourceCode,
      );
  }
}
