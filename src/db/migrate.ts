import type { SqliteDatabase } from './client';
import migration001 from './migrations/001_initial.sql?raw';
import migration002 from './migrations/002_phase1_catalog_campaigns.sql?raw';

export interface MigrationDefinition {
  id: string;
  sql: string;
}

export const MIGRATIONS: readonly MigrationDefinition[] = [
  {
    id: '001_initial',
    sql: migration001,
  },
  {
    id: '002_phase1_catalog_campaigns',
    sql: migration002,
  },
];

/**
 * Runs pending SQLite migrations inside transactions and returns all applied migration IDs.
 */
export function runMigrations(
  db: SqliteDatabase,
  migrations: readonly MigrationDefinition[] = MIGRATIONS,
): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db
    .prepare<[], { id: string }>('SELECT id FROM schema_migrations ORDER BY id ASC')
    .all();
  const appliedSet = new Set(appliedRows.map((row) => row.id));

  const insertMigration = db.prepare<[string, number]>(
    'INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)',
  );

  for (const migration of migrations) {
    if (appliedSet.has(migration.id)) {
      continue;
    }

    const applyTransaction = db.transaction(() => {
      db.exec(migration.sql);
      insertMigration.run(migration.id, Date.now());
    });

    applyTransaction();
    appliedSet.add(migration.id);
  }

  return Array.from(appliedSet).sort();
}
