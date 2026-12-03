import type { SqlDb, SqlValue } from './sql.js';

/**
 * The parts of a better-sqlite3 database the adapter uses, so `shared` needn't depend on
 * better-sqlite3 (the server and the tests bring their own).
 */
export interface BetterSqliteDatabase {
  // unknown parameters, so better-sqlite3's own (stricter, overloaded) statement types fit.
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number };
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
  transaction(fn: () => unknown): () => unknown;
}

/** Prepared statements are reused; IN lists make many one-off strings, so the cache is capped. */
const STATEMENT_CACHE_MAX = 300;

/**
 * better-sqlite3 behind the vault's SqlDb interface: the server's database, and the in-memory
 * ones the tests use. Its transactions nest as savepoints.
 */
export function betterSqliteDb(sqlite: BetterSqliteDatabase): SqlDb {
  const cache = new Map<string, ReturnType<BetterSqliteDatabase['prepare']>>();
  const prepare = (sql: string) => {
    let stmt = cache.get(sql);
    if (!stmt) {
      stmt = sqlite.prepare(sql);
      if (cache.size >= STATEMENT_CACHE_MAX) cache.clear();
      cache.set(sql, stmt);
    }
    return stmt;
  };
  return {
    run: (sql, ...params) => ({ changes: prepare(sql).run(...params).changes }),
    get: <T>(sql: string, ...params: SqlValue[]) => prepare(sql).get(...params) as T | undefined,
    all: <T>(sql: string, ...params: SqlValue[]) => prepare(sql).all(...params) as T[],
    transaction: <T>(fn: () => T) => sqlite.transaction(fn)() as T,
  };
}
