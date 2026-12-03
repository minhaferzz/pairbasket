import {
  ApiClientError,
  lookupIdsFor,
  parsePairingInput,
  type BackupLogItem,
  type Device,
  type ImportSummary,
  type Protocol,
  type RestoreResponse,
  type TrashedDevice,
} from '@pairbasket/shared';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as PhoneInfo from 'expo-device';
import { addNetworkStateListener } from 'expo-network';
import { openDatabaseSync } from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import {
  NetworkError,
  assertSafeConnection,
  createApi,
  normalizeServerUrl,
  type Api,
  type BulkUpdateInput,
  type Connection,
  type CreateDeviceInput,
  type ServerSettings,
  type UpdateDeviceInput,
} from './lib/api';
import { clearExports } from './lib/exportFiles';
import { lookupDcl } from './lib/dcl';
import { prepareVaultDb } from './lib/localDb';
import { EMPTY_SNAPSHOT, LocalVault, type ListKind, type VaultSnapshot } from './lib/localVault';
import { appPhotoFiles, photoTransport } from './lib/photoFiles';
import { findServer, isPhoneKey, phoneKeyParts, type Route } from './lib/route';
import { downloadAndShare, shareTextFile } from './lib/serverFiles';
import * as store from './lib/storage';
import type { MergePreview, SyncTransport } from './lib/syncEngine';

export type { ListKind, VaultSnapshot };

/** `error`: the phone's vault couldn't be opened; `openError` says why, and `retryOpen` tries again. */
type Status = 'loading' | 'ready' | 'error';

/** Whether the phone's vault syncs with a PairBasket server. */
export type VaultMode = 'local' | 'server';

/** Thrown by what only a server can do (its backups, its settings) while none is connected. */
export class NeedsServerError extends Error {
  constructor() {
    super('That needs a PairBasket server. Connect one in Settings.');
    this.name = 'NeedsServerError';
  }
}

/** What a scanned or typed code turned out to be, checked on the phone. */
export interface CheckedCode {
  payload: string;
  protocol: Protocol;
  manualCode: string;
  qrPayload: string | null;
  /** The model's name from the CSA's product list, for a Matter code. */
  suggestedName: string | null;
  manufacturer: string | null;
  /** From a Matter QR code's optional serial-number field. */
  serialNumber: string | null;
  /** A saved device that already holds this code. */
  duplicateDeviceId: string | null;
  duplicateBlocking: boolean;
}

/** Something answered but couldn't prove it holds the key: not this vault, or a rotated key. */
export class UnrecognizedServerError extends Error {
  constructor() {
    super(
      'Something answered at PairBasket’s address, but it isn’t your PairBasket, or the key doesn’t match anymore.'
    );
    this.name = 'UnrecognizedServerError';
  }
}

/** The server answered but is older than this app (no key proof, or no sync). */
export class OutdatedServerError extends Error {
  constructor() {
    super('Your PairBasket server needs updating before this app can sync with it. Your codes are safe on this phone.');
    this.name = 'OutdatedServerError';
  }
}

/** This phone's own key was revoked in the web app (Settings › Phones). */
export class KeyRevokedError extends Error {
  constructor() {
    super(
      'This phone was disconnected from PairBasket in the web app. Your codes are safe on this phone; connect it again to sync.'
    );
    this.name = 'KeyRevokedError';
  }
}

/** Why no address could be used: a revoked key, an old server, the wrong server or key, or no answer. */
function notFoundError(found: { outdated: boolean; unrecognized: boolean; revoked?: boolean }): Error {
  if (found.revoked) return new KeyRevokedError();
  if (found.outdated) return new OutdatedServerError();
  if (found.unrecognized) return new UnrecognizedServerError();
  return new NetworkError();
}

const routeDeps = {
  fetchImpl: (...args: Parameters<typeof fetch>) => fetch(...args),
  sha256: async (data: Uint8Array) =>
    new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as Uint8Array<ArrayBuffer>)),
  randomBytes: (n: number) => Crypto.getRandomBytes(n),
};

/** What checking a newly entered address found. */
export type AddressCheck = 'verified' | 'unreachable' | 'unrecognized' | 'outdated' | 'revoked' | 'removed';

/** What connecting a server will do: shown before anything is sent. */
export interface ConnectPlan {
  connection: Connection;
  /** Devices on the server now. */
  serverDevices: number;
  /** When this phone has devices of its own: what merging the two vaults would do. */
  merge: MergePreview | null;
  /** The server's vault id. */
  vaultId: string;
  /**
   * Connecting again to the vault this phone already syncs with (its key was revoked): only
   * the key changes. Unsent changes are kept and go at the next sync; there's nothing to merge.
   */
  again: boolean;
}

/**
 * Trades a pairing code from the web app's QR, or the main key, for a key of this phone's
 * own, named after the phone, so it can be revoked on its own. A server from before phone keys
 * keeps the main key.
 */
async function withPhoneKey(api: Api, connection: Connection): Promise<Connection> {
  if (isPhoneKey(connection.apiKey)) return connection;
  try {
    const { token } = await api.createPhoneKey(PhoneInfo.modelName ?? PhoneInfo.deviceName ?? 'Phone');
    return { ...connection, apiKey: token };
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 404) return connection;
    throw err;
  }
}

/** A change is synced this long after it's made, so a burst of edits goes in one push. */
const SYNC_DELAY_MS = 2000;

interface VaultContextValue {
  status: Status;
  /** Why the vault couldn't be opened, when `status` is `error`. */
  openError: string | null;
  /** Tries opening the vault again after an error. */
  retryOpen: () => void;
  mode: VaultMode;
  connection: Connection | null;
  /** Where the server was last reached: the home or the away address. Null when unreachable. */
  route: Route | null;
  snapshot: VaultSnapshot;
  /** Each device's sticker photo on the phone, as a file uri, by device id. */
  photos: Record<string, string>;
  /** Sets a device's sticker photo from a taken or chosen image (a file uri). */
  setStickerPhoto: (deviceId: string, uri: string) => Promise<void>;
  removeStickerPhoto: (deviceId: string) => Promise<void>;
  /** Whether the last sync reached the server. Null until the first attempt, and with no server. */
  online: boolean | null;
  syncing: boolean;
  lastSyncError: string | null;
  /** This phone's key was revoked in the web app: it can connect again with a new QR. */
  revoked: boolean;
  /** When the last sync finished (phone clock). */
  lastSyncedAt: string | null;
  /** Changes made on this phone that haven't reached the server yet. */
  pendingChanges: number;
  /** Checks a server and, when this phone has devices, previews merging the two vaults. */
  prepareConnect: (connection: Connection) => Promise<ConnectPlan>;
  /** Connects the server from a plan, sends this phone's vault if it has one, and syncs. */
  connect: (plan: ConnectPlan) => Promise<void>;
  /** Not connecting after all: the key made for this phone while checking is revoked. */
  cancelConnect: (plan: ConnectPlan) => Promise<void>;
  /** Stops syncing: removes the server's key; the vault stays on the phone. */
  disconnect: () => Promise<void>;
  /**
   * Changes the home address or sets/clears the away address, saving it even if it can't be
   * checked from here (the key still only goes to an address that proves itself), and says
   * what the check found.
   */
  setAddress: (which: 'home' | 'away', url: string | null) => Promise<AddressCheck>;
  sync: () => Promise<void>;
  checkCode: (payload: string, protocol?: Protocol) => Promise<CheckedCode>;
  saveNewDevice: (input: CreateDeviceInput) => Promise<Device>;
  updateDevice: (id: string, input: UpdateDeviceInput) => Promise<Device>;
  addCode: (id: string, payload: string, protocol?: Protocol) => Promise<Device>;
  deleteDevice: (id: string) => Promise<void>;
  /** What's in Trash, and how many days a device stays there. */
  listTrash: () => Promise<{ items: TrashedDevice[]; retentionDays: number }>;
  /** Brings a device back. Throws ApiClientError DUPLICATE_PAYLOAD when a live device has its code. */
  restoreDevice: (id: string) => Promise<Device>;
  purgeDevice: (id: string) => Promise<void>;
  emptyTrash: () => Promise<number>;
  /** Area, category, status or added tags for several devices. Resolves to how many changed. */
  bulkUpdate: (ids: string[], changes: BulkUpdateInput) => Promise<number>;
  /** Moves several devices to Trash. Resolves to how many moved. */
  bulkDelete: (ids: string[]) => Promise<number>;
  /** Puts several devices back from Trash (Undo after a bulk delete). */
  restoreDevices: (ids: string[]) => Promise<RestoreResponse>;
  /** One device with every selected device's codes; the others go to Trash. */
  mergeDevices: (targetId: string, sourceIds: string[]) => Promise<Device>;
  createArea: (name: string) => Promise<string>;
  createCategory: (name: string) => Promise<string>;
  /** Renames an area, category or tag. A tag renamed onto another's name merges into it. */
  renameListItem: (kind: ListKind, id: string, name: string) => Promise<{ name: string; merged: boolean }>;
  /** Deletes an area, category or tag; devices keep everything else. */
  deleteListItem: (kind: ListKind, id: string) => Promise<void>;
  /** The server's settings, for its backup schedule (Settings › Backups). Needs the server. */
  getServerSettings: () => Promise<ServerSettings>;
  /** Settings › Backups: the server's backup log, and a backup made now. Need the server. */
  listBackups: () => Promise<BackupLogItem[]>;
  backUpNow: () => Promise<BackupLogItem>;
  /** Restores a backup file: into the phone's vault, or with a server, on the server. */
  restoreBackup: (bundle: unknown, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }) => Promise<ImportSummary>;
  /** Downloads a file from the server (a backup or an export) and opens the share sheet. */
  shareServerFile: (path: string, filename: string, mimeType: string) => Promise<void>;
  /** Saves a copy of the phone's vault (backup .json or spreadsheet .csv) through the share sheet. */
  sharePhoneCopy: (format: 'json' | 'csv') => Promise<void>;
  /** Whether new Matter devices get their maker and model from the CSA's list (an app preference). */
  phoneLookup: boolean;
  setPhoneLookup: (on: boolean) => Promise<void>;
}

const VaultContext = createContext<VaultContextValue | null>(null);

export function useVault(): VaultContextValue {
  const value = useContext(VaultContext);
  if (!value) throw new Error('useVault must be used inside VaultProvider');
  return value;
}

/** The server's sync endpoints, as the engine calls them. */
const transportFor = (api: Api): SyncTransport => ({
  push: (body, dryRun) => api.syncPush(body, dryRun),
  pull: (since, limit) => api.syncPull(since, limit),
});

/** A sync failure in words for Settings and the device list. */
function describeSyncError(err: unknown): string {
  if (err instanceof NetworkError)
    return 'Couldn’t reach PairBasket. Changes are saved on this phone and will sync later.';
  if (err instanceof ApiClientError && err.code === 'KEY_REVOKED') return new KeyRevokedError().message;
  if (err instanceof ApiClientError && err.status === 401) {
    return 'PairBasket didn’t accept this phone’s key. Connect again with a fresh QR from the web app.';
  }
  // A server from before sync has no sync endpoints.
  if (err instanceof ApiClientError && err.status === 404) return new OutdatedServerError().message;
  return err instanceof Error ? err.message : 'Sync failed.';
}

export function VaultProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [openError, setOpenError] = useState<string | null>(null);
  const [openAttempt, setOpenAttempt] = useState(0);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [snapshot, setSnapshot] = useState<VaultSnapshot>(EMPTY_SNAPSHOT);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [online, setOnline] = useState<boolean | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pendingChanges, setPendingChanges] = useState(0);
  const [route, setRoute] = useState<Route | null>(null);
  const [phoneLookup, setPhoneLookupState] = useState(true);

  // Refs hold the latest values for async work that outlives a render.
  const connectionRef = useRef<Connection | null>(null);
  const routeRef = useRef<Route | null>(null);
  const localRef = useRef<LocalVault | null>(null);
  const syncingRef = useRef(false);
  const syncAgainRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phoneLookupRef = useRef(true);

  const applyRoute = useCallback((next: Route | null) => {
    routeRef.current = next;
    setRoute(next);
  }, []);

  /** The vault, once it's open (the screens render only after that). */
  const vault = useCallback((): LocalVault => {
    if (!localRef.current) throw new Error('The vault isn’t open yet.');
    return localRef.current;
  }, []);

  /** Shows what's in the vault now, and how many changes wait for the server. */
  const show = useCallback(() => {
    const local = localRef.current;
    if (!local) return;
    setSnapshot(local.snapshot());
    setPhotos(local.photos.all());
    setPendingChanges(local.sync.pendingCount());
  }, []);

  /**
   * The API at the address where the server proved itself. `fresh` looks again (each sync
   * does, so moving between home and away is picked up); otherwise the last one is reused.
   * The key is only ever sent to an address that passed the check.
   */
  const ensureApi = useCallback(
    async (fresh = false): Promise<Api> => {
      const c = connectionRef.current;
      if (!c) throw new NeedsServerError();
      if (fresh || !routeRef.current) {
        const found = await findServer(c, routeDeps);
        if (!found.route) {
          applyRoute(null);
          const err = notFoundError(found);
          // "Offline" only when nothing answered; an old or different server did answer.
          setOnline(err instanceof NetworkError ? false : true);
          throw err;
        }
        applyRoute(found.route);
      }
      return createApi({ ...c, serverUrl: routeRef.current!.url });
    },
    [applyRoute]
  );

  /** Pushes what's waiting and pulls what changed. One at a time; a request meanwhile runs after. */
  const runSync = useCallback(
    async (options: { full?: boolean } = {}) => {
      const local = localRef.current;
      if (!local) return;
      if (!connectionRef.current) {
        // Nothing to sync with; Trash still empties on schedule.
        if (local.purgeExpired()) show();
        return;
      }
      if (syncingRef.current) {
        syncAgainRef.current = true;
        return;
      }
      syncingRef.current = true;
      setSyncing(true);
      try {
        do {
          syncAgainRef.current = false;
          const api = await ensureApi(true);
          // Connected with the main key (before phone keys, or a server that was older): swap
          // it for this phone's own key now, quietly. The sync below uses the new key.
          const c: Connection = connectionRef.current!;
          if (!isPhoneKey(c.apiKey)) {
            const next: Connection = await withPhoneKey(api, c).catch(() => c);
            if (next !== c) {
              await store.saveConnection(next);
              connectionRef.current = next;
              setConnection(next);
            }
          }
          const summary = await local.sync.run(transportFor(api), options);
          setRevoked(false);
          // Connected before vault ids: learn it now, for connecting again later.
          if (!local.sync.vaultId) local.sync.vaultId = (await api.getMeta()).vaultId;
          // Photos after the vault, so new devices are on the server before their photos.
          show();
          await local.photos.sync(photoTransport(api));
          setOnline(true);
          setLastSyncedAt(new Date().toISOString());
          setLastSyncError(
            summary.refused.length
              ? `${summary.refused.length === 1 ? 'A change' : `${summary.refused.length} changes`} couldn’t be saved on PairBasket, so its version was kept: ${summary.refused[0]}`
              : null
          );
          show();
        } while (syncAgainRef.current);
      } catch (err) {
        if (err instanceof NetworkError) {
          setOnline(false);
          applyRoute(null);
        }
        setLastSyncError(describeSyncError(err));
        setRevoked(err instanceof KeyRevokedError || (err instanceof ApiClientError && err.code === 'KEY_REVOKED'));
        show();
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [ensureApi, applyRoute, show]
  );

  const sync = useCallback(() => runSync(), [runSync]);

  /** Syncs a moment after a change, so a burst of edits goes together. */
  const scheduleSync = useCallback(() => {
    if (!connectionRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void runSync(), SYNC_DELAY_MS);
  }, [runSync]);

  /** A change to the vault: shown at once, and synced shortly after. */
  const change = useCallback(
    async <T,>(work: (v: LocalVault) => Promise<T>): Promise<T> => {
      try {
        return await work(vault());
      } finally {
        show();
        scheduleSync();
      }
    },
    [vault, show, scheduleSync]
  );

  // Open the vault, then sync if a server is connected. If it can't be opened (a migration
  // that fails, a full disk), say so with a way to try again, rather than staying on the splash.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // Files shared last time (backups, label images) aren't needed any more.
        clearExports();
        const db = openDatabaseSync('vault.db');
        const local = new LocalVault(
          prepareVaultDb(db),
          (n) => Crypto.getRandomBytes(n),
          (sql) => db.execSync(sql),
          appPhotoFiles()
        );
        localRef.current = local;
        const prefs = await store.loadPrefs();
        phoneLookupRef.current = prefs.lookupMakerModel;
        setPhoneLookupState(prefs.lookupMakerModel);

        const saved = await store.loadConnection();
        // A saved connection that isn't syncing yet: start, sending what the phone has.
        if (saved && !local.sync.recording) local.sync.begin(local.store, local.store.listDevices().length > 0);
        local.purgeExpired();
        if (cancelled) return;
        connectionRef.current = saved;
        setConnection(saved);
        show();
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        localRef.current = null;
        setOpenError(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [show, openAttempt]);

  const retryOpen = useCallback(() => {
    setOpenError(null);
    setStatus('loading');
    setOpenAttempt((n) => n + 1);
  }, []);

  // Sync when connected, when the app comes back to the front, and when the network returns.
  useEffect(() => {
    if (!connection) return;
    // On the next tick, so the vault shows before the first sync's state changes.
    const first = setTimeout(() => void runSync(), 0);
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void runSync();
    });
    const netSub = addNetworkStateListener((state) => {
      if (state.isConnected) void runSync();
    });
    return () => {
      clearTimeout(first);
      appSub.remove();
      netSub.remove();
    };
  }, [connection, runSync]);

  const prepareConnect = useCallback(
    async (next: Connection): Promise<ConnectPlan> => {
      assertSafeConnection(next);
      if (connectionRef.current && !revoked)
        throw new Error('This phone already syncs with a server. Stop syncing first.');
      const found = await findServer(next, routeDeps);
      if (!found.route) {
        // The server doesn't know a pairing code once it's used or has run out.
        if (found.revoked && next.apiKey.startsWith('pbp.')) {
          throw new ApiClientError(401, 'PAIRING_EXPIRED', 'That QR has expired or was already used.', {});
        }
        throw notFoundError(found);
      }
      // The pairing code (or main key) is traded for this phone's own key first: a pairing code
      // opens nothing else, and the preview below needs to read the server.
      const connection = await withPhoneKey(createApi({ ...next, serverUrl: found.route.url }), next);
      const api = createApi({ ...connection, serverUrl: found.route.url });
      const meta = await api.getMeta();
      const local = vault();
      // Connecting again to the same vault: just the new key, nothing to merge.
      if (connectionRef.current && meta.vaultId && meta.vaultId === local.sync.vaultId) {
        return { connection, serverDevices: meta.deviceCount, merge: null, vaultId: meta.vaultId, again: true };
      }
      const hasDevices = local.store.listDevices().length + local.store.listTrash().length > 0;
      let merge: MergePreview | null = null;
      if (hasDevices) {
        try {
          merge = await local.sync.previewMerge(local.store, transportFor(api));
        } catch (err) {
          if (err instanceof ApiClientError && err.status === 404) throw new OutdatedServerError();
          throw err;
        }
      }
      return { connection, serverDevices: meta.deviceCount, merge, vaultId: meta.vaultId, again: false };
    },
    [vault, revoked]
  );

  const cancelConnect = useCallback(async (plan: ConnectPlan) => {
    const key = phoneKeyParts(plan.connection.apiKey);
    if (!key || !isPhoneKey(plan.connection.apiKey)) return;
    const found = await findServer(plan.connection, routeDeps).catch(() => null);
    if (!found?.route) return;
    await createApi({ ...plan.connection, serverUrl: found.route.url })
      .revokePhoneKey(key.id)
      .catch(() => undefined);
  }, []);

  const connect = useCallback(
    async (plan: ConnectPlan) => {
      const local = vault();
      // This phone gets its own key; the main key from the QR isn't kept.
      const found = await findServer(plan.connection, routeDeps);
      if (!found.route) throw notFoundError(found);
      let connection = await withPhoneKey(
        createApi({ ...plan.connection, serverUrl: found.route.url }),
        plan.connection
      );
      const previous = connectionRef.current;
      if (plan.again && previous) {
        // The same vault: keep the addresses set on this phone, with the new key, unless
        // neither answers now; then the address the QR came from.
        const kept: Connection = { ...previous, apiKey: connection.apiKey };
        const reachable = await findServer(kept, routeDeps).catch(() => null);
        connection = reachable?.route ? kept : { ...connection, awayUrl: previous.awayUrl };
        await store.saveConnection(connection);
      } else {
        // Another vault (or the first): this phone's records go to the server first; then
        // everything comes back merged. A previous server's unsent changes are part of that.
        if (previous) {
          local.sync.stop();
          local.photos.stop();
        }
        await store.saveConnection(connection);
        const s = local.store;
        local.sync.begin(
          s,
          s.listDevices().length + s.listTrash().length + s.listAreas().length + s.listTags().length > 0
        );
        local.photos.begin();
      }
      local.sync.vaultId = plan.vaultId;
      plan = { ...plan, connection };
      connectionRef.current = plan.connection;
      applyRoute(null);
      setConnection(plan.connection);
      setLastSyncError(null);
      setRevoked(false);
      show();
      await runSync();
    },
    [vault, applyRoute, show, runSync]
  );

  const setAddress = useCallback(
    async (which: 'home' | 'away', url: string | null): Promise<AddressCheck> => {
      const c = connectionRef.current;
      if (!c) throw new NeedsServerError();
      const value = url?.trim() ? normalizeServerUrl(url) : null;
      if (which === 'home' && !value) throw new Error('The home address can’t be empty.');
      const next: Connection = which === 'home' ? { ...c, serverUrl: value! } : { ...c, awayUrl: value };
      assertSafeConnection(next);
      // Check just this address. Saved either way: until it proves itself it's never sent the key.
      let check: AddressCheck = 'removed';
      if (value) {
        const found = await findServer({ serverUrl: value, apiKey: c.apiKey }, routeDeps);
        // Your PairBasket answered but says this phone's key was revoked: say that, not
        // "couldn't be checked", and show Settings' Connect again.
        if (found.revoked) setRevoked(true);
        check = found.route
          ? 'verified'
          : found.revoked
            ? 'revoked'
            : found.outdated
              ? 'outdated'
              : found.unrecognized
                ? 'unrecognized'
                : 'unreachable';
      }
      await store.saveConnection(next);
      connectionRef.current = next;
      setConnection(next);
      applyRoute(null);
      void runSync();
      return check;
    },
    [runSync, applyRoute]
  );

  const disconnect = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    await store.clearConnection();
    vault().sync.stop();
    vault().photos.stop();
    connectionRef.current = null;
    applyRoute(null);
    setConnection(null);
    setOnline(null);
    setLastSyncError(null);
    setRevoked(false);
    setLastSyncedAt(null);
    show();
  }, [vault, applyRoute, show]);

  const checkCode = useCallback(
    async (payload: string, protocol?: Protocol): Promise<CheckedCode> => {
      // Decoding happens on the phone, so a bad code is caught even offline. Throws PairingCodeError.
      const parsed = parsePairingInput(payload, protocol);
      const owner = vault().store.findCodeOwner(parsed);
      const ids =
        parsed.protocol === 'matter' ? lookupIdsFor([{ payload: parsed.qrPayload ?? parsed.manualCode }]) : null;
      const names = ids && phoneLookupRef.current ? await lookupDcl(ids.vendorId, ids.productId) : null;
      return {
        payload,
        protocol: parsed.protocol,
        manualCode: parsed.manualCode,
        qrPayload: parsed.qrPayload,
        suggestedName: names?.productName ?? null,
        manufacturer: names?.vendorName ?? null,
        serialNumber:
          parsed.protocol === 'matter' && parsed.decoded.kind === 'qr' ? (parsed.decoded.serialNumber ?? null) : null,
        duplicateDeviceId: owner?.deviceId ?? null,
        duplicateBlocking: owner?.blocking ?? false,
      };
    },
    [vault]
  );

  const saveNewDevice = useCallback(
    async (input: CreateDeviceInput) => {
      // Maker and model from the CSA's list when they weren't typed.
      const ids = lookupIdsFor(input.codes);
      const lookup =
        ids && phoneLookupRef.current && (!input.manufacturer?.trim() || !input.model?.trim())
          ? await lookupDcl(ids.vendorId, ids.productId)
          : null;
      return change((v) => v.createDevice(input, lookup));
    },
    [change]
  );

  const updateDevice = useCallback(
    (id: string, input: UpdateDeviceInput) => change((v) => v.updateDevice(id, input)),
    [change]
  );
  const addCode = useCallback(
    (id: string, payload: string, protocol?: Protocol) => change((v) => v.addCode(id, { payload, protocol })),
    [change]
  );
  const deleteDevice = useCallback(
    async (id: string) => {
      await change((v) => v.deleteDevices([id]));
    },
    [change]
  );
  const listTrash = useCallback(() => vault().listTrash(), [vault]);
  const restoreDevice = useCallback((id: string) => change((v) => v.restoreDevice(id)), [change]);
  const purgeDevice = useCallback((id: string) => change((v) => v.purgeDevice(id)), [change]);
  const emptyTrash = useCallback(() => change((v) => v.emptyTrash()), [change]);
  const bulkUpdate = useCallback(
    (ids: string[], changes: BulkUpdateInput) => change((v) => v.bulkUpdate(ids, changes)),
    [change]
  );
  const bulkDelete = useCallback((ids: string[]) => change((v) => v.deleteDevices(ids)), [change]);
  const restoreDevices = useCallback((ids: string[]) => change((v) => v.restoreDevices(ids)), [change]);
  const mergeDevices = useCallback(
    (targetId: string, sourceIds: string[]) => change((v) => v.mergeDevices(targetId, sourceIds)),
    [change]
  );
  const createArea = useCallback((name: string) => change((v) => v.createArea(name)), [change]);
  const createCategory = useCallback((name: string) => change((v) => v.createCategory(name)), [change]);
  const renameListItem = useCallback(
    (kind: ListKind, id: string, name: string) => change((v) => v.renameListItem(kind, id, name)),
    [change]
  );
  const deleteListItem = useCallback(
    (kind: ListKind, id: string) => change((v) => v.deleteListItem(kind, id)),
    [change]
  );

  const getServerSettings = useCallback(async () => (await ensureApi()).getSettings(), [ensureApi]);
  const listBackups = useCallback(async () => (await ensureApi()).listBackups(), [ensureApi]);
  const backUpNow = useCallback(async () => (await ensureApi()).runBackupNow(), [ensureApi]);

  const restoreBackup = useCallback(
    async (bundle: unknown, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }) => {
      if (!connectionRef.current) {
        const local = vault();
        if (opts.dryRun) return local.importBundle(bundle, opts);
        return change((v) => v.importBundle(bundle, opts));
      }
      // With a server, the server restores (its rules, its photos) and the phone pulls it all.
      const summary = await (await ensureApi()).importBundle(bundle, opts);
      if (!opts.dryRun) await runSync({ full: true });
      return summary;
    },
    [vault, change, ensureApi, runSync]
  );

  const shareServerFile = useCallback(
    async (path: string, filename: string, mimeType: string) => {
      const api = await ensureApi();
      await downloadAndShare(api.authorized(path), filename, mimeType);
    },
    [ensureApi]
  );

  const sharePhoneCopy = useCallback(
    async (format: 'json' | 'csv') => {
      const file = vault().exportFile(format, Constants.expoConfig?.version ?? 'mobile');
      await shareTextFile(file.text, file.filename, file.mimeType);
    },
    [vault]
  );

  const setStickerPhoto = useCallback(
    async (deviceId: string, uri: string) => {
      try {
        await vault().photos.set(deviceId, uri, vault().sync.recording);
      } finally {
        show();
        scheduleSync();
      }
    },
    [vault, show, scheduleSync]
  );

  const removeStickerPhoto = useCallback(
    async (deviceId: string) => {
      vault().photos.remove(deviceId, vault().sync.recording);
      show();
      scheduleSync();
    },
    [vault, show, scheduleSync]
  );

  const setPhoneLookup = useCallback(async (on: boolean) => {
    phoneLookupRef.current = on;
    setPhoneLookupState(on);
    await store.savePrefs({ lookupMakerModel: on });
  }, []);

  const value = useMemo<VaultContextValue>(
    () => ({
      status,
      openError,
      retryOpen,
      mode: connection ? 'server' : 'local',
      connection,
      route,
      snapshot,
      photos,
      setStickerPhoto,
      removeStickerPhoto,
      online,
      syncing,
      lastSyncError,
      revoked,
      lastSyncedAt,
      pendingChanges,
      prepareConnect,
      connect,
      cancelConnect,
      disconnect,
      setAddress,
      sync,
      checkCode,
      saveNewDevice,
      updateDevice,
      addCode,
      deleteDevice,
      listTrash,
      restoreDevice,
      purgeDevice,
      emptyTrash,
      bulkUpdate,
      bulkDelete,
      restoreDevices,
      mergeDevices,
      createArea,
      createCategory,
      renameListItem,
      deleteListItem,
      getServerSettings,
      listBackups,
      backUpNow,
      restoreBackup,
      shareServerFile,
      sharePhoneCopy,
      phoneLookup,
      setPhoneLookup,
    }),
    [
      status,
      openError,
      retryOpen,
      connection,
      route,
      snapshot,
      photos,
      setStickerPhoto,
      removeStickerPhoto,
      online,
      syncing,
      lastSyncError,
      revoked,
      lastSyncedAt,
      pendingChanges,
      prepareConnect,
      connect,
      cancelConnect,
      disconnect,
      setAddress,
      sync,
      checkCode,
      saveNewDevice,
      updateDevice,
      addCode,
      deleteDevice,
      listTrash,
      restoreDevice,
      purgeDevice,
      emptyTrash,
      bulkUpdate,
      bulkDelete,
      restoreDevices,
      mergeDevices,
      createArea,
      createCategory,
      renameListItem,
      deleteListItem,
      getServerSettings,
      listBackups,
      backUpNow,
      restoreBackup,
      shareServerFile,
      sharePhoneCopy,
      phoneLookup,
      setPhoneLookup,
    ]
  );

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}
