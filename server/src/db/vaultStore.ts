import crypto from 'node:crypto';
import { VaultStore, uuidv7, type SqlDb } from '@pairbasket/shared';
import type Database from 'better-sqlite3';

/** Prepared statements are reused; IN lists make many one-off strings, so the cache is capped. */
const STATEMENT_CACHE_MAX = 300;

/** better-sqlite3 behind the shared store's SqlDb interface. Its transactions nest as savepoints. */
export function toSqlDb(sqlite: Database.Database): SqlDb {
  const cache = new Map<string, Database.Statement>();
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
    get: <T>(sql: string, ...params: Parameters<SqlDb['get']>[1][]) => prepare(sql).get(...params) as T | undefined,
    all: <T>(sql: string, ...params: Parameters<SqlDb['all']>[1][]) => prepare(sql).all(...params) as T[],
    transaction: (fn) => sqlite.transaction(fn)(),
  };
}

export const newId = () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n)));

export function createVaultStore(sqlite: Database.Database): VaultStore {
  return new VaultStore(toSqlDb(sqlite), { newId });
}
