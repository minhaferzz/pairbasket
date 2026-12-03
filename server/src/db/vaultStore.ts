import crypto from 'node:crypto';
import { VaultStore, betterSqliteDb, uuidv7 } from '@pairbasket/shared';
import type Database from 'better-sqlite3';

export const newId = () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n)));

export function createVaultStore(sqlite: Database.Database): VaultStore {
  return new VaultStore(betterSqliteDb(sqlite), { newId });
}
