import {
  DEVICE_EXTERNAL_IDS_SQL,
  VAULT_SCHEMA_SQL,
  seedDefaultCategories,
  type SqlDb,
  type SqlValue,
} from '@pairbasket/shared';
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * The phone's own vault database: forward-only migrations tracked in `PRAGMA user_version`,
 * like the server's. Never edit a shipped one; add the next.
 */
const MIGRATIONS: { version: number; up: (db: SQLiteDatabase) => void }[] = [
  { version: 1, up: (db) => db.execSync(VAULT_SCHEMA_SQL) },
  { version: 2, up: (db) => db.execSync(SYNC_TABLES_SQL) },
  { version: 3, up: (db) => db.execSync(PHOTOS_TABLE_SQL) },
  // A device's ids in other systems, one per system (see schema.ts).
  { version: 4, up: (db) => db.execSync(DEVICE_EXTERNAL_IDS_SQL) },
  // Clean up external ids left behind when devices were removed with foreign keys off.
  {
    version: 5,
    up: (db) => db.execSync('DELETE FROM device_external_ids WHERE device_id NOT IN (SELECT id FROM devices);'),
  },
];

/**
 * Sticker photos kept on the phone (photos.ts): the file for each device, the server's copy
 * it matches (null until uploaded, or with no server), and what's waiting: 'upload' or
 * 'delete' (a delete keeps its row, without a file, until the server has it).
 */
export const PHOTOS_TABLE_SQL = `
  CREATE TABLE photos (
    device_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    file TEXT,
    server_path TEXT,
    pending TEXT,
    PRIMARY KEY (device_id, kind)
  );
`;

/**
 * Sync with a server (see syncEngine.ts): the changes made here and not yet sent, in order,
 * and the sync state (cursor, client id).
 *
 * The unique live-code indexes go: while pulling, the server is the authority, and a record
 * it sends may briefly share a code with a change here that hasn't been pushed yet. The next
 * push resolves it (the server merges the two). Every change made on the phone still goes
 * through the store's duplicate checks.
 */
export const SYNC_TABLES_SQL = `
  CREATE TABLE pending_ops (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    op_id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    record_id TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_pending_ops_record ON pending_ops(kind, record_id);
  CREATE TABLE sync_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  DROP INDEX IF EXISTS idx_pairing_codes_live_qr;
  DROP INDEX IF EXISTS idx_pairing_codes_live_manual;
`;

export function migrate(db: SQLiteDatabase): void {
  db.execSync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const from = db.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
  for (const m of MIGRATIONS.filter((m) => m.version > from)) {
    // Each migration and its version bump land together, or not at all.
    db.withTransactionSync(() => {
      m.up(db);
      db.execSync(`PRAGMA user_version = ${m.version}`);
    });
  }
}

/**
 * expo-sqlite behind the shared store's SqlDb interface. Transactions nest with savepoints
 * (the store's merge runs Trash inside its own transaction), which `withTransactionSync`
 * doesn't do.
 */
export function toSqlDb(db: SQLiteDatabase): SqlDb {
  let depth = 0;
  return {
    run: (sql, ...params: SqlValue[]) => ({ changes: db.runSync(sql, params).changes }),
    get: <T>(sql: string, ...params: SqlValue[]) => db.getFirstSync<T>(sql, params) ?? undefined,
    all: <T>(sql: string, ...params: SqlValue[]) => db.getAllSync<T>(sql, params),
    transaction: <T>(fn: () => T): T => {
      const outer = depth === 0;
      const savepoint = `sp${depth}`;
      db.execSync(outer ? 'BEGIN' : `SAVEPOINT ${savepoint}`);
      depth++;
      try {
        const result = fn();
        db.execSync(outer ? 'COMMIT' : `RELEASE ${savepoint}`);
        return result;
      } catch (err) {
        // The work or its commit failed: undo this level. If the undo fails too, the first
        // error is the one worth reporting.
        try {
          db.execSync(outer ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        } catch {
          // Reported: err.
        }
        throw err;
      } finally {
        // Once per level, whatever happened, so the next transaction starts at the right depth.
        depth--;
      }
    },
  };
}

/** Opens the vault, brings it up to date, and adds the default categories to a new one. */
export function prepareVaultDb(db: SQLiteDatabase): SqlDb {
  migrate(db);
  const sql = toSqlDb(db);
  seedDefaultCategories(sql);
  return sql;
}
