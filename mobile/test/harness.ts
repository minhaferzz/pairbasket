import crypto from 'node:crypto';

import {
  SyncService,
  VAULT_SCHEMA_SQL,
  VaultStore,
  addSyncSchema,
  seedDefaultCategories,
  uuidv7,
  type SqlDb,
} from '@pairbasket/shared';
import Database from 'better-sqlite3';
import type { SQLiteDatabase } from 'expo-sqlite';

import { prepareVaultDb } from '../src/lib/localDb';
import { LocalVault } from '../src/lib/localVault';
import type { PhotoFiles, PhotoTransport } from '../src/lib/photos';
import type { SyncTransport } from '../src/lib/syncEngine';

/** Shared by the sync and photo tests: a server in memory, and phones with their own vaults. */
export const randomBytes = (n: number) => new Uint8Array(crypto.randomBytes(n));
export const newId = () => uuidv7(randomBytes);

export function betterSqlite(sqlite: Database.Database): SqlDb {
  return {
    run: (sql, ...params) => ({ changes: sqlite.prepare(sql).run(...params).changes }),
    get: (sql, ...params) => sqlite.prepare(sql).get(...params) as never,
    all: (sql, ...params) => sqlite.prepare(sql).all(...params) as never,
    transaction: (fn) => sqlite.transaction(fn)(),
  };
}

/** A PairBasket server in memory, reached as over the network (JSON both ways). */
export function makeServer() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(VAULT_SCHEMA_SQL);
  const db = betterSqlite(sqlite);
  seedDefaultCategories(db);
  sqlite.transaction(() => addSyncSchema(db, (s) => sqlite.exec(s)))();
  const store = new VaultStore(db, { newId });
  const service = new SyncService(store, db);
  let down = false;
  let pushesBeforeFailure = Infinity;
  const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const transport: SyncTransport = {
    async push(request, dryRun) {
      if (down || pushesBeforeFailure-- <= 0) throw new Error('Couldn’t reach PairBasket.');
      return roundTrip(service.push(roundTrip(request), { dryRun }));
    },
    async pull(since, limit) {
      if (down) throw new Error('Couldn’t reach PairBasket.');
      return roundTrip(service.pull(since, limit));
    },
  };
  // Photos on the server: the store's path column, a made-up file name per upload.
  let uploads = 0;
  const photoFor = (deviceId: string) => store.getDevice(deviceId, { includeDeleted: true })?.stickerImagePath ?? null;
  const photos: PhotoTransport = {
    async upload(deviceId) {
      if (down) throw new Error('Couldn’t reach PairBasket.');
      if (!store.getDevice(deviceId, { includeDeleted: true })) return null;
      const path = `server-${deviceId}-${++uploads}.jpg`;
      store.setPhotoPath(deviceId, 'sticker', path);
      return path;
    },
    async download(deviceId, name) {
      if (down) throw new Error('Couldn’t reach PairBasket.');
      downloaded.push({ deviceId, name, path: photoFor(deviceId) });
      return true;
    },
    async remove(deviceId) {
      if (down) throw new Error('Couldn’t reach PairBasket.');
      if (store.getDevice(deviceId)) store.setPhotoPath(deviceId, 'sticker', null);
    },
  };
  const downloaded: { deviceId: string; name: string; path: string | null }[] = [];
  return {
    store,
    service,
    transport,
    photos,
    downloaded,
    setDown: (value: boolean) => (down = value),
    failAfterPushes: (n: number) => (pushesBeforeFailure = n),
  };
}

/** A phone: its own vault in its own database, as the app opens it. */
export function makePhone() {
  const sqlite = new Database(':memory:');
  const params = (p?: unknown) => (Array.isArray(p) ? p : p === undefined ? [] : [p]);
  const expo = {
    execSync: (source: string) => void sqlite.exec(source),
    runSync: (source: string, p?: unknown) => ({ changes: sqlite.prepare(source).run(...params(p)).changes }),
    getFirstSync: (source: string, p?: unknown) => sqlite.prepare(source).get(...params(p)) ?? null,
    getAllSync: (source: string, p?: unknown) => sqlite.prepare(source).all(...params(p)),
    withTransactionSync: (task: () => void) => sqlite.transaction(task)(),
  } as unknown as SQLiteDatabase;
  const files = memoryFiles();
  const vault = new LocalVault(prepareVaultDb(expo), randomBytes, (sql) => sqlite.exec(sql), files);
  return Object.assign(vault, { files });
}

/** A photo folder in memory: file name to what it holds. */
export function memoryFiles(): PhotoFiles & { contents: Map<string, string> } {
  const contents = new Map<string, string>();
  return {
    contents,
    async save(source, name) {
      contents.set(name, `copy of ${source}`);
    },
    remove(name) {
      contents.delete(name);
    },
    uri: (name) => `file:///photos/${name}`,
    list: () => [...contents.keys()],
  };
}
