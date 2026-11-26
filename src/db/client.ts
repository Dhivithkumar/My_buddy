import Database from 'better-sqlite3';

export type SqliteDatabase = Database.Database;

export interface OpenDatabaseOptions {
  dbPath: string;
  readonly?: boolean;
}

/**
 * Opens an operational SQLite database configured with WAL mode, foreign keys,
 * busy timeout, and a ~64 MB page cache cap per blueprint constraints.
 */
export function openDatabase(options: OpenDatabaseOptions): SqliteDatabase {
  const db = new Database(options.dbPath, {
    readonly: options.readonly ?? false,
  });

  if (!options.readonly) {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
  }
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('cache_size = -65536');

  return db;
}
