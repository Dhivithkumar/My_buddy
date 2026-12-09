import { z } from 'zod';
import { SERVICE_PRESETS } from '../../core/catalog/service-presets';
import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  CreateServiceInputSchema,
  PortfolioUrlSchema,
  SetServiceActiveInputSchema,
  UpdateServiceInputSchema,
  type CreateServiceInput,
  type ServiceRecord,
  type UpdateServiceInput,
} from '../../shared/schemas';
import type { SqliteDatabase } from '../client';

interface ServiceRow {
  id: string;
  code: string;
  name: string;
  description: string;
  price_from: number | null;
  portfolio_urls_json: string;
  active: number;
  created_at: string;
  updated_at: string;
}

const PortfolioArraySchema = z.array(PortfolioUrlSchema);

function parsePortfolioJson(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    const result = PortfolioArraySchema.safeParse(parsed);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

function mapServiceRow(row: ServiceRow): ServiceRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    priceFrom: row.price_from,
    portfolioUrls: parsePortfolioJson(row.portfolio_urls_json),
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ServiceRepository {
  constructor(private readonly db: SqliteDatabase) {}

  list(): ServiceRecord[] {
    const rows = this.db
      .prepare<[], ServiceRow>('SELECT * FROM service ORDER BY active DESC, name ASC, created_at ASC')
      .all();
    return rows.map(mapServiceRow);
  }

  getById(id: string): ServiceRecord | null {
    const row = this.db
      .prepare<[string], ServiceRow>('SELECT * FROM service WHERE id = ?')
      .get(id);
    return row ? mapServiceRow(row) : null;
  }

  getByCode(code: string): ServiceRecord | null {
    const row = this.db
      .prepare<[string], ServiceRow>('SELECT * FROM service WHERE code = ?')
      .get(code.trim().toLowerCase());
    return row ? mapServiceRow(row) : null;
  }

  create(input: CreateServiceInput): ServiceRecord {
    const parsed = CreateServiceInputSchema.parse(input);
    const now = nowIsoUtc();
    const id = newUlid();
    const portfolioJson = JSON.stringify(parsed.portfolioUrls);
    const priceFrom = parsed.priceFrom ?? null;

    const tx = this.db.transaction(() => {
      const existing = this.getByCode(parsed.code);
      if (existing) {
        throw new Error(`Service code "${parsed.code}" already exists`);
      }

      this.db
        .prepare(
          `INSERT INTO service (
            id, code, name, description, price_from, portfolio_urls_json, active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          parsed.code,
          parsed.name,
          parsed.description,
          priceFrom,
          portfolioJson,
          parsed.active ? 1 : 0,
          now,
          now,
        );

      const created = this.getById(id);
      if (!created) {
        throw new Error('Failed to load newly created service');
      }
      return created;
    });

    return tx.immediate();
  }

  update(input: UpdateServiceInput): ServiceRecord {
    const parsed = UpdateServiceInputSchema.parse(input);
    const now = nowIsoUtc();
    const portfolioJson = JSON.stringify(parsed.portfolioUrls);
    const priceFrom = parsed.priceFrom ?? null;

    const tx = this.db.transaction(() => {
      const current = this.getById(parsed.id);
      if (!current) {
        throw new Error(`Service "${parsed.id}" not found`);
      }

      const duplicate = this.getByCode(parsed.code);
      if (duplicate && duplicate.id !== parsed.id) {
        throw new Error(`Service code "${parsed.code}" already exists`);
      }

      this.db
        .prepare(
          `UPDATE service
           SET code = ?,
               name = ?,
               description = ?,
               price_from = ?,
               portfolio_urls_json = ?,
               active = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          parsed.code,
          parsed.name,
          parsed.description,
          priceFrom,
          portfolioJson,
          parsed.active ? 1 : 0,
          now,
          parsed.id,
        );

      const updated = this.getById(parsed.id);
      if (!updated) {
        throw new Error(`Service "${parsed.id}" not found after update`);
      }
      return updated;
    });

    return tx.immediate();
  }

  setActive(id: string, active: boolean): ServiceRecord {
    const parsed = SetServiceActiveInputSchema.parse({ id, active });
    const now = nowIsoUtc();

    const info = this.db
      .prepare('UPDATE service SET active = ?, updated_at = ? WHERE id = ?')
      .run(parsed.active ? 1 : 0, now, parsed.id);

    if (info.changes === 0) {
      throw new Error(`Service "${parsed.id}" not found`);
    }

    const updated = this.getById(parsed.id);
    if (!updated) {
      throw new Error(`Service "${parsed.id}" not found`);
    }
    return updated;
  }

  /**
   * Idempotently adds or activates curated beginner service presets so new users
   * can start searching in one click without filling forms from scratch.
   */
  quickAddPresets(presetCodes: readonly string[]): ServiceRecord[] {
    const requested = new Set(presetCodes.map((c) => c.trim().toLowerCase()));
    const presets = SERVICE_PRESETS.filter((p) => requested.has(p.code));
    if (presets.length === 0) {
      throw new Error('No recognized service preset codes were selected.');
    }

    const tx = this.db.transaction(() => {
      const result: ServiceRecord[] = [];
      for (const preset of presets) {
        const existing = this.getByCode(preset.code);
        if (existing) {
          result.push(existing.active ? existing : this.setActive(existing.id, true));
        } else {
          result.push(
            this.create({
              code: preset.code,
              name: preset.name,
              description: preset.description,
              priceFrom: preset.priceFrom,
              portfolioUrls: [],
              active: true,
            }),
          );
        }
      }
      return result;
    });

    return tx.immediate();
  }
}
