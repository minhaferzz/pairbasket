import crypto from 'node:crypto';

import {
  ApiClientError,
  PushRequestSchema,
  SERVER_FEATURES,
  SyncService,
  CURRENT_VAULT_SCHEMA_SQL,
  VaultStore,
  addSyncSchema,
  betterSqliteDb,
  seedDefaultCategories,
  uuidv7,
  type SqlDb,
} from '@pairbasket/shared';
import Database from 'better-sqlite3';
import type { SQLiteDatabase } from 'expo-sqlite';

import { NetworkError, type Api, type Connection } from '../src/lib/api';
import { prepareVaultDb } from '../src/lib/localDb';
import { LocalVault } from '../src/lib/localVault';
import type { PhotoFiles, PhotoTransport } from '../src/lib/photos';
import type { FindResult } from '../src/lib/route';
import type { SyncTransport } from '../src/lib/syncEngine';

/** Shared by the sync and photo tests: a server in memory, and phones with their own vaults. */
export const randomBytes = (n: number) => new Uint8Array(crypto.randomBytes(n));
export const newId = () => uuidv7(randomBytes);

/** A PairBasket server in memory, reached as over the network (JSON both ways). */
export function makeServer() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(CURRENT_VAULT_SCHEMA_SQL);
  const db = betterSqliteDb(sqlite);
  seedDefaultCategories(db);
  sqlite.transaction(() => addSyncSchema(db, (s) => sqlite.exec(s)))();
  const store = new VaultStore(db, { newId });
  const service = new SyncService(store, db);
  let down = false;
  // A server from before external ids: it ignores the ones pushed and sends none.
  let old = false;
  let pushesBeforeFailure = Infinity;
  const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const withoutExternal = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value), (key, v: unknown) => (old && key === 'external' ? undefined : v)) as T;
  const transport: SyncTransport = {
    async push(request, dryRun) {
      if (down || pushesBeforeFailure-- <= 0) throw new Error('Couldn’t reach PairBasket.');
      // Checked as the server checks it (too many changes in one push is a 400 there).
      return roundTrip(service.push(PushRequestSchema.parse(withoutExternal(request)), { dryRun }));
    },
    async pull(since, limit) {
      if (down) throw new Error('Couldn’t reach PairBasket.');
      return withoutExternal(service.pull(since, limit));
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
    setOld: (value: boolean) => (old = value),
    isOld: () => old,
    isDown: () => down,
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

/** Where the server in memory answers. */
export const SERVER_URL = 'http://192.168.1.20:8484';
export const MAIN_KEY = 'pb_main-key-for-tests';

/**
 * The server's API as the phone reaches it (lib/api.ts and route.ts's findServer), over a
 * server in memory: the main key, phone keys it makes and revokes, one-time pairing codes, a
 * vault id, and an address that can go down. `phoneKeys: false` is a server from before phone
 * keys.
 */
export function serverApi(
  server: ReturnType<typeof makeServer>,
  { vaultId = 'vault-1', phoneKeys = true, url = SERVER_URL } = {}
) {
  const keys = new Map<string, { name: string; secret: string; revoked: boolean }>();
  const pairings = new Set<string>();
  let n = 0;
  const calls: string[] = [];
  /** Each call's name with the kind of key it came with: `syncPull main`, `syncPull phone`. */
  const keyed: string[] = [];

  /** What the server makes of a key: one it accepts, one it revoked or used up, or a stranger's. */
  const judge = (key: string): 'ok' | 'revoked' | 'unknown' => {
    if (key === MAIN_KEY) return 'ok';
    const [kind, id, secret] = key.split('.');
    if (kind === 'pbp') return pairings.has(key) ? 'ok' : 'revoked';
    const k = kind === 'pbd' && id ? keys.get(id) : undefined;
    if (!k || k.secret !== secret) return 'unknown';
    return k.revoked ? 'revoked' : 'ok';
  };

  const findServer = async (c: Connection): Promise<FindResult> => {
    const none = { route: null, unrecognized: false, outdated: false };
    const here = c.serverUrl === url ? 'home' : c.awayUrl === url ? 'away' : null;
    if (!here || server.isDown()) return none;
    const verdict = judge(c.apiKey);
    if (verdict === 'revoked') return { ...none, revoked: true };
    if (verdict === 'unknown') return { ...none, unrecognized: true };
    return { route: { name: here, url }, unrecognized: false, outdated: false };
  };

  const createApi = (c: Connection): Api => {
    /** Each call checks the network and the key first, as the server does. */
    const guard = (name: string) => {
      calls.push(name);
      keyed.push(`${name} ${c.apiKey === MAIN_KEY ? 'main' : c.apiKey.startsWith('pbd.') ? 'phone' : 'pairing'}`);
      if (server.isDown() || c.serverUrl !== url) throw new NetworkError();
      const verdict = judge(c.apiKey);
      if (verdict === 'revoked') throw new ApiClientError(401, 'KEY_REVOKED', 'This phone was disconnected.');
      if (verdict === 'unknown') throw new ApiClientError(401, 'UNAUTHORIZED', 'Invalid API key');
    };
    const api = {
      async getMeta() {
        guard('getMeta');
        return {
          vaultId,
          deviceCount: server.store.listDevices().length,
          ...(server.isOld() ? {} : { features: [...SERVER_FEATURES] }),
        };
      },
      async syncPush(body: Parameters<SyncTransport['push']>[0], dryRun = false) {
        guard('syncPush');
        return server.transport.push(body, dryRun);
      },
      async syncPull(since: number, limit: number) {
        guard('syncPull');
        return server.transport.pull(since, limit);
      },
      async createPhoneKey(name: string) {
        guard('createPhoneKey');
        if (!phoneKeys) throw new ApiClientError(404, 'NOT_FOUND', 'Not found');
        // A pairing code is good for this once.
        if (c.apiKey.startsWith('pbp.')) pairings.delete(c.apiKey);
        const id = `k${++n}`;
        const secret = `s${n}`;
        keys.set(id, { name, secret, revoked: false });
        return { id, name, createdAt: '', lastUsedAt: null, token: `pbd.${id}.${secret}` };
      },
      async revokePhoneKey(id: string) {
        guard('revokePhoneKey');
        const k = keys.get(id);
        if (k) k.revoked = true;
        return { ok: true as const };
      },
      async importBundle(bundle: unknown, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }) {
        guard('importBundle');
        return server.store.importBundle(bundle, opts);
      },
      async listBackups() {
        guard('listBackups');
        return [];
      },
    };
    return api as unknown as Api;
  };

  return {
    findServer,
    createApi,
    calls,
    keyed,
    /** A one-time code for the web app's Connect the app QR. */
    pairingCode: () => {
      const code = `pbp.p${++n}.x${n}`;
      pairings.add(code);
      return { serverUrl: url, apiKey: code, awayUrl: null } as Connection;
    },
    /** Revokes a phone's key, as Settings › Phones does. */
    revoke: (token: string) => {
      const k = keys.get(token.split('.')[1] ?? '');
      if (k) k.revoked = true;
    },
    activeKeys: () => [...keys].filter(([, k]) => !k.revoked).map(([id, k]) => ({ id, name: k.name })),
  };
}
