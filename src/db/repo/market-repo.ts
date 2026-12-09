import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  computeNextCursorAfterCell,
  validateMarketCellEntry,
  type MarketCellLastStatus,
  type MarketCellRecord,
  type MarketRotationStateRecord,
} from '../../core/markets/rotation';
import type { CategoryDefinition } from '../../shared/schemas';
import type { SqliteDatabase } from '../client';

interface MarketCellRow {
  id: string;
  country_code: string;
  city: string;
  state: string | null;
  category_code: string;
  enabled: number;
  sort_order: number;
  last_run_at: string | null;
  last_status: MarketCellLastStatus;
  last_skip_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface MarketRotationStateRow {
  id: string;
  cursor_sort_order: number;
  last_cell_id: string | null;
  total_cycles: number;
  updated_at: string;
}

function mapMarketCellRow(row: MarketCellRow): MarketCellRecord {
  return {
    id: row.id,
    countryCode: row.country_code,
    city: row.city,
    state: row.state,
    categoryCode: row.category_code,
    enabled: row.enabled === 1,
    sortOrder: row.sort_order,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    lastSkipReason: row.last_skip_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRotationStateRow(row: MarketRotationStateRow): MarketRotationStateRecord {
  return {
    id: row.id,
    cursorSortOrder: row.cursor_sort_order,
    lastCellId: row.last_cell_id,
    totalCycles: row.total_cycles,
    updatedAt: row.updated_at,
  };
}

export class MarketRepository {
  constructor(private readonly db: SqliteDatabase) {}

  listCells(): MarketCellRecord[] {
    const rows = this.db
      .prepare<[], MarketCellRow>(
        'SELECT * FROM market_cell ORDER BY sort_order ASC, created_at ASC, id ASC',
      )
      .all();
    return rows.map(mapMarketCellRow);
  }

  getCellById(id: string): MarketCellRecord | null {
    const row = this.db
      .prepare<[string], MarketCellRow>('SELECT * FROM market_cell WHERE id = ?')
      .get(id);
    return row ? mapMarketCellRow(row) : null;
  }

  createCell(
    input: {
      countryCode: string;
      city: string;
      state?: string | null;
      categoryCode: string;
      enabled?: boolean;
    },
    categories: readonly CategoryDefinition[],
  ): MarketCellRecord {
    const validation = validateMarketCellEntry(
      {
        countryCode: input.countryCode,
        city: input.city,
        categoryCode: input.categoryCode,
      },
      categories,
    );
    if (!validation.valid) {
      throw new Error(validation.errors.join(' '));
    }

    const tx = this.db.transaction(() => {
      const existing = this.db
        .prepare<[string, string, string], { id: string }>(
          'SELECT id FROM market_cell WHERE country_code = ? AND LOWER(city) = LOWER(?) AND category_code = ?',
        )
        .get(validation.normalizedCountry, validation.normalizedCity, validation.normalizedCategory);
      if (existing) {
        throw new Error(
          `Market cell (${validation.normalizedCountry} / ${validation.normalizedCity} / ${validation.normalizedCategory}) already exists.`,
        );
      }

      const maxRow = this.db
        .prepare<[], { max_order: number | null }>('SELECT MAX(sort_order) as max_order FROM market_cell')
        .get();
      const sortOrder = (maxRow?.max_order ?? 0) + 1;
      const id = newUlid();
      const now = nowIsoUtc();

      this.db
        .prepare(
          `INSERT INTO market_cell (
            id, country_code, city, state, category_code, enabled, sort_order,
            last_run_at, last_status, last_skip_reason, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'never', NULL, ?, ?)`,
        )
        .run(
          id,
          validation.normalizedCountry,
          validation.normalizedCity,
          input.state?.trim() || null,
          validation.normalizedCategory,
          input.enabled === false ? 0 : 1,
          sortOrder,
          now,
          now,
        );

      return this.getCellById(id)!;
    });

    return tx();
  }

  setCellEnabled(id: string, enabled: boolean): MarketCellRecord {
    const existing = this.getCellById(id);
    if (!existing) {
      throw new Error(`Market cell not found: ${id}`);
    }
    const now = nowIsoUtc();
    this.db
      .prepare('UPDATE market_cell SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, now, id);
    return this.getCellById(id)!;
  }

  deleteCell(id: string): void {
    this.db.prepare('DELETE FROM market_cell WHERE id = ?').run(id);
  }

  reorderCells(orderedIds: readonly string[]): MarketCellRecord[] {
    const tx = this.db.transaction(() => {
      const current = this.listCells();
      const existingIds = new Set(current.map((c) => c.id));
      for (const id of orderedIds) {
        if (!existingIds.has(id)) {
          throw new Error(`Unknown market cell ID in reorder list: ${id}`);
        }
      }
      const remaining = current.map((c) => c.id).filter((id) => !orderedIds.includes(id));
      const fullOrder = [...orderedIds, ...remaining];
      const now = nowIsoUtc();
      const updateStmt = this.db.prepare(
        'UPDATE market_cell SET sort_order = ?, updated_at = ? WHERE id = ?',
      );
      fullOrder.forEach((id, index) => {
        updateStmt.run(index + 1, now, id);
      });
      return this.listCells();
    });
    return tx();
  }

  markCellOutcome(
    cellId: string,
    status: MarketCellLastStatus,
    skipReason: string | null = null,
  ): void {
    const now = nowIsoUtc();
    this.db
      .prepare(
        `UPDATE market_cell
         SET last_run_at = ?, last_status = ?, last_skip_reason = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, status, skipReason, now, cellId);
  }

  getRotationState(): MarketRotationStateRecord {
    const row = this.db
      .prepare<[string], MarketRotationStateRow>(
        'SELECT * FROM market_rotation_state WHERE id = ?',
      )
      .get('default');
    if (!row) {
      const now = nowIsoUtc();
      this.db
        .prepare(
          `INSERT OR IGNORE INTO market_rotation_state (id, cursor_sort_order, last_cell_id, total_cycles, updated_at)
           VALUES ('default', 0, NULL, 0, ?)`,
        )
        .run(now);
      return {
        id: 'default',
        cursorSortOrder: 0,
        lastCellId: null,
        totalCycles: 0,
        updatedAt: now,
      };
    }
    return mapRotationStateRow(row);
  }

  advanceRotationCursor(processedCell: MarketCellRecord, wrappedPastEnd = false): MarketRotationStateRecord {
    const tx = this.db.transaction(() => {
      const cells = this.listCells();
      const current = this.getRotationState();
      const { nextCursorSortOrder, nextTotalCycles } = computeNextCursorAfterCell(
        cells,
        processedCell,
        wrappedPastEnd,
        current.totalCycles,
      );
      const now = nowIsoUtc();
      this.db
        .prepare(
          `UPDATE market_rotation_state
           SET cursor_sort_order = ?, last_cell_id = ?, total_cycles = ?, updated_at = ?
           WHERE id = 'default'`,
        )
        .run(nextCursorSortOrder, processedCell.id, nextTotalCycles, now);
      return this.getRotationState();
    });
    return tx();
  }
}
