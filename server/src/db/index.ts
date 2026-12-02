import fs from 'node:fs';
import path from 'node:path';
import { seedDefaultCategories } from '@pairbasket/shared';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { runMigrations } from './migrations.js';
import { toSqlDb } from './vaultStore.js';
import * as schema from './schema.js';

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export interface DbHandle {
  sqlite: Database.Database;
  db: AppDatabase;
}

export interface OpenDatabaseOptions {
  /** Where the pre-migration safety snapshot is written. Omit to skip it (tests). */
  backupsDir?: string;
}

export function openDatabase(dbPath: string, options: OpenDatabaseOptions = {}): DbHandle {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');

  const migration = runMigrations(sqlite, { backupsDir: options.backupsDir });
  if (migration.applied.length > 0 && migration.fromVersion > 0) {
    console.log(
      `[PairBasket] Migrated database schema v${migration.fromVersion} -> v${migration.toVersion} ` +
        `(${migration.applied.join(', ')})` +
        (migration.snapshotPath ? `; pre-migration snapshot: ${migration.snapshotPath}` : '')
    );
  } else if (migration.applied.length > 0 && migration.snapshotPath) {
    console.log(
      `[PairBasket] Adopted existing database into schema migrations (now v${migration.toVersion}); ` +
        `pre-migration snapshot: ${migration.snapshotPath}`
    );
  }

  seedDefaultCategories(toSqlDb(sqlite));

  const db = drizzle(sqlite, { schema });
  return { sqlite, db };
}
