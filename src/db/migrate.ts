import type { SqliteDatabase } from './client';
import migration001 from './migrations/001_initial.sql?raw';
import migration002 from './migrations/002_phase1_catalog_campaigns.sql?raw';
import migration003 from './migrations/003_phase2_discovery_entities.sql?raw';
import migration004 from './migrations/004_phase3_webintel_contacts_evidence.sql?raw';
import migration005 from './migrations/005_phase4_opportunities_scoring.sql?raw';
import migration006 from './migrations/006_phase5_ai_outreach_gmail.sql?raw';
import migration007 from './migrations/007_phase6_crm_reminders_insights.sql?raw';
import migration008 from './migrations/008_phase6b_daily_lead_drop.sql?raw';
import migration009 from './migrations/009_phase7_evidence_depth.sql?raw';
import migration010 from './migrations/010_phase8_learning_hardening.sql?raw';
import migration011 from './migrations/011_custom_categories_and_discovery_goals.sql?raw';
import migration012 from './migrations/012_research_owner_and_service_opportunities.sql?raw';
import migration013 from './migrations/013_outreach_modes_autosend_and_sequences.sql?raw';
import migration014 from './migrations/014_daily_routine_notifications.sql?raw';

export interface MigrationDefinition {
  id: string;
  sql: string;
  requiresForeignKeysOff?: boolean;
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
  {
    id: '003_phase2_discovery_entities',
    sql: migration003,
  },
  {
    id: '004_phase3_webintel_contacts_evidence',
    sql: migration004,
  },
  {
    id: '005_phase4_opportunities_scoring',
    sql: migration005,
  },
  {
    id: '006_phase5_ai_outreach_gmail',
    sql: migration006,
  },
  {
    id: '007_phase6_crm_reminders_insights',
    sql: migration007,
  },
  {
    id: '008_phase6b_daily_lead_drop',
    sql: migration008,
  },
  {
    id: '009_phase7_evidence_depth',
    sql: migration009,
    requiresForeignKeysOff: true,
  },
  {
    id: '010_phase8_learning_hardening',
    sql: migration010,
    requiresForeignKeysOff: true,
  },
  {
    id: '011_custom_categories_and_discovery_goals',
    sql: migration011,
  },
  {
    id: '012_research_owner_and_service_opportunities',
    sql: migration012,
  },
  {
    id: '013_outreach_modes_autosend_and_sequences',
    sql: migration013,
  },
  {
    id: '014_daily_routine_notifications',
    sql: migration014,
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
      if (migration.requiresForeignKeysOff) {
        const fkViolations = db.pragma('foreign_key_check') as unknown[];
        if (fkViolations.length > 0) {
          throw new Error(
            `Migration ${migration.id} failed PRAGMA foreign_key_check (${fkViolations.length} violation(s))`,
          );
        }
      }
      insertMigration.run(migration.id, Date.now());
    });

    if (migration.requiresForeignKeysOff) {
      const prevFk = db.pragma('foreign_keys', { simple: true }) as number;
      db.pragma('foreign_keys = OFF');
      try {
        applyTransaction();
      } finally {
        if (prevFk) {
          db.pragma('foreign_keys = ON');
        }
      }
    } else {
      applyTransaction();
    }

    appliedSet.add(migration.id);
  }

  return Array.from(appliedSet).sort();
}
