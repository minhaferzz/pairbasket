import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { runMigrations } from './migrations.js';
import * as schema from './schema.js';

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export interface DbHandle {
  sqlite: Database.Database;
  db: AppDatabase;
}

const DEFAULT_CATEGORIES = [
  { id: 'cat_lighting', name: 'Lighting', icon: 'lightbulb', color: '#f59e0b' },
  { id: 'cat_plugs', name: 'Plugs', icon: 'plug', color: '#3b82f6' },
  { id: 'cat_switches', name: 'Switches', icon: 'toggle-right', color: '#8b5cf6' },
  { id: 'cat_sensors', name: 'Sensors', icon: 'radar', color: '#10b981' },
  { id: 'cat_locks', name: 'Locks', icon: 'lock', color: '#ef4444' },
  { id: 'cat_climate', name: 'Climate', icon: 'thermometer', color: '#06b6d4' },
  { id: 'cat_bridges', name: 'Bridges & Hubs', icon: 'router', color: '#6366f1' },
  { id: 'cat_appliances', name: 'Appliances', icon: 'refrigerator', color: '#ec4899' },
  { id: 'cat_other', name: 'Other', icon: 'cpu', color: '#64748b' },
];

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
      `[MatterVault] Migrated database schema v${migration.fromVersion} -> v${migration.toVersion} ` +
        `(${migration.applied.join(', ')})` +
        (migration.snapshotPath ? `; pre-migration snapshot: ${migration.snapshotPath}` : '')
    );
  } else if (migration.applied.length > 0 && migration.snapshotPath) {
    console.log(
      `[MatterVault] Adopted existing database into schema migrations (now v${migration.toVersion}); ` +
        `pre-migration snapshot: ${migration.snapshotPath}`
    );
  }

  const countRow = sqlite.prepare('SELECT COUNT(*) AS count FROM categories').get() as { count: number };
  if (countRow.count === 0) {
    const insert = sqlite.prepare('INSERT INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)');
    const tx = sqlite.transaction(() => {
      for (const cat of DEFAULT_CATEGORIES) {
        insert.run(cat.id, cat.name, cat.icon, cat.color);
      }
    });
    tx();
  }

  const db = drizzle(sqlite, { schema });
  return { sqlite, db };
}
