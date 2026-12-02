/**
 * The small, synchronous slice of SQLite the vault store needs. The server adapts
 * `better-sqlite3` to it and the phone adapts `expo-sqlite`, so the same rules run on both.
 */
export type SqlValue = string | number | null;

export interface SqlDb {
  /** Runs a write. `changes` is the number of rows it touched. */
  run(sql: string, ...params: SqlValue[]): { changes: number };
  get<T>(sql: string, ...params: SqlValue[]): T | undefined;
  all<T>(sql: string, ...params: SqlValue[]): T[];
  /** Runs `fn` atomically and returns its result. Must nest (savepoints). */
  transaction<T>(fn: () => T): T;
}

/** `(?, ?, ?)` for an IN list. */
export const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');
