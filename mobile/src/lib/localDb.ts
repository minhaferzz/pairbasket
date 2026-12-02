import { VAULT_SCHEMA_SQL, seedDefaultCategories, type SqlDb, type SqlValue } from '@pairbasket/shared';
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * The phone's own vault database: forward-only migrations tracked in `PRAGMA user_version`,
 * like the server's. Never edit a shipped one; add the next.
 */
const MIGRATIONS: { version: number; up: (db: SQLiteDatabase) => void }[] = [
  { version: 1, up: (db) => db.execSync(VAULT_SCHEMA_SQL) },
];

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
      const savepoint = `sp${depth}`;
      db.execSync(depth === 0 ? 'BEGIN' : `SAVEPOINT ${savepoint}`);
      depth++;
      try {
        const result = fn();
        depth--;
        db.execSync(depth === 0 ? 'COMMIT' : `RELEASE ${savepoint}`);
        return result;
      } catch (err) {
        depth--;
        db.execSync(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        throw err;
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
