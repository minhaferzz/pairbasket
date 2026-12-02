import { lookupIdsFor, parsePairingInput, type Device, type ParseResponse, type Protocol } from '@pairbasket/shared';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { addNetworkStateListener } from 'expo-network';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { openDatabaseSync } from 'expo-sqlite';
import { AppState } from 'react-native';

import {
  ApiClientError,
  NetworkError,
  assertSafeConnection,
  createApi,
  normalizeServerUrl,
  type Api,
  type BulkUpdateInput,
  type Connection,
  type CreateDeviceInput,
  type RestoreResult,
  type BackupLogItem,
  type ImportSummary,
  type ServerSettings,
  type TrashedDevice,
  type UpdateDeviceInput,
} from './lib/api';
import { lookupDcl } from './lib/dcl';
import { prepareVaultDb } from './lib/localDb';
import { LocalVault } from './lib/localVault';
import { findServer, type Route } from './lib/route';
import { downloadAndShare, shareTextFile } from './lib/serverFiles';
import * as store from './lib/storage';
import {
  EMPTY_SNAPSHOT,
  addToExisting,
  newLocalId,
  pull,
  push,
  type PendingCode,
  type PendingDevice,
  type VaultSnapshot,
} from './lib/sync';

type Status = 'loading' | 'ready';

/** Where the vault lives: on this phone, or on a connected PairBasket server (until sync replaces it). */
export type VaultMode = 'local' | 'server';

/** Thrown by what only a server can do (its backups, its settings) while the vault is on the phone. */
export class NeedsServerError extends Error {
  constructor() {
    super('That needs a PairBasket server. Connect one in Settings.');
    this.name = 'NeedsServerError';
  }
}

/** What a scanned or typed code turned out to be, checked on the phone and, if reachable, the server. */
export interface CheckedCode {
  payload: string;
  protocol: Protocol;
  manualCode: string;
  qrPayload: string | null;
  /** From the server's vendor/product lookup; null offline. */
  suggestedName: string | null;
  manufacturer: string | null;
  /** From a Matter QR code's optional serial-number field. */
  serialNumber: string | null;
  /** A saved device that already holds this code. */
  duplicateDeviceId: string | null;
  duplicateBlocking: boolean;
  checkedOnline: boolean;
}

/** Something answered but couldn't prove it holds the key: not this vault, or a rotated key. */
export class UnrecognizedServerError extends Error {
  constructor() {
    super('Something answered at PairBasket’s address, but it isn’t your PairBasket, or the key doesn’t match anymore.');
    this.name = 'UnrecognizedServerError';
  }
}

/** The server answered but is older than this app: it can't prove it holds the key yet. */
export class OutdatedServerError extends Error {
  constructor() {
    super('Your PairBasket server needs updating before this app can use it. Showing the copy on this phone.');
    this.name = 'OutdatedServerError';
  }
}

/** Why no address could be used: an old server, the wrong server or key, or no answer at all. */
function notFoundError(found: { outdated: boolean; unrecognized: boolean }): Error {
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
export type AddressCheck = 'verified' | 'unreachable' | 'unrecognized' | 'outdated' | 'removed';

export type SaveResult = { kind: 'saved'; device: Device } | { kind: 'queued'; item: PendingDevice };

interface VaultContextValue {
  status: Status;
  mode: VaultMode;
  connection: Connection | null;
  /** Where the vault was last reached: the home or the away address. Null when unreachable. */
  route: Route | null;
  snapshot: VaultSnapshot;
  queue: PendingDevice[];
  /** Whether the last request reached the server. Null until the first attempt, and always with no server. */
  online: boolean | null;
  syncing: boolean;
  lastSyncError: string | null;
  connect: (connection: Connection) => Promise<void>;
  disconnect: () => Promise<void>;
  /**
   * Changes the home address or sets/clears the away address, saving it even if it can't be
   * checked from here (the key still only goes to an address that proves itself), and says
   * what the check found.
   */
  setAddress: (which: 'home' | 'away', url: string | null) => Promise<AddressCheck>;
  sync: () => Promise<void>;
  checkCode: (payload: string, protocol?: Protocol) => Promise<CheckedCode>;
  saveNewDevice: (input: CreateDeviceInput, codes: PendingCode[]) => Promise<SaveResult>;
  updateDevice: (id: string, input: UpdateDeviceInput) => Promise<Device>;
  addCode: (id: string, payload: string, protocol?: Protocol) => Promise<Device>;
  deleteDevice: (id: string) => Promise<void>;
  /** What's in the server's Trash, and how many days a device stays there. Needs the server. */
  listTrash: () => Promise<{ items: TrashedDevice[]; retentionDays: number }>;
  /** Brings a device back. Throws ApiClientError DUPLICATE_PAYLOAD when a live device has its code. */
  restoreDevice: (id: string) => Promise<Device>;
  purgeDevice: (id: string) => Promise<void>;
  emptyTrash: () => Promise<number>;
  /** Area, category, status or added tags for several devices. Needs the server. Resolves to how many changed. */
  bulkUpdate: (ids: string[], changes: BulkUpdateInput) => Promise<number>;
  /** Moves several devices to Trash. Needs the server. Resolves to how many moved. */
  bulkDelete: (ids: string[]) => Promise<number>;
  /** Puts several devices back from Trash (Undo after a bulk delete). */
  restoreDevices: (ids: string[]) => Promise<RestoreResult>;
  /** One device with every selected device's codes; the others go to Trash. */
  mergeDevices: (targetId: string, sourceIds: string[]) => Promise<Device>;
  createArea: (name: string) => Promise<string>;
  createCategory: (name: string) => Promise<string>;
  /** Renames an area, category or tag. A tag renamed onto another's name merges into it. Needs the server. */
  renameListItem: (kind: ListKind, id: string, name: string) => Promise<{ name: string; merged: boolean }>;
  /** Deletes an area, category or tag; devices keep everything else. Needs the server. */
  deleteListItem: (kind: ListKind, id: string) => Promise<void>;
  /** The server-wide settings (Settings › General), and changing them. Need the server. */
  getServerSettings: () => Promise<ServerSettings>;
  updateServerSettings: (changes: { dclLookupEnabled?: boolean }) => Promise<ServerSettings>;
  /** Settings › Backups: the server's backup log, a backup made now, and restoring a file. */
  listBackups: () => Promise<BackupLogItem[]>;
  backUpNow: () => Promise<BackupLogItem>;
  restoreBackup: (bundle: unknown, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }) => Promise<ImportSummary>;
  /** Downloads a file from the server (a backup or an export) and opens the share sheet. */
  shareServerFile: (path: string, filename: string, mimeType: string) => Promise<void>;
  /** Saves a copy of the phone's vault (backup .json or spreadsheet .csv) through the share sheet. */
  sharePhoneCopy: (format: 'json' | 'csv') => Promise<void>;
  /** With the vault on the phone: whether new Matter devices get their maker and model from the CSA's list. */
  phoneLookup: boolean;
  setPhoneLookup: (on: boolean) => Promise<void>;
  removeQueued: (localId: string) => Promise<void>;
  addQueuedToExisting: (localId: string) => Promise<Device | null>;
}

/** The lists managed in Settings, as on the web app. */
export type ListKind = 'areas' | 'categories' | 'tags';

const VaultContext = createContext<VaultContextValue | null>(null);

export function useVault(): VaultContextValue {
  const value = useContext(VaultContext);
  if (!value) throw new Error('useVault must be used inside VaultProvider');
  return value;
}

export function VaultProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [connection, setConnection] = useState<Connection | null>(null);
  const [snapshot, setSnapshot] = useState<VaultSnapshot>(EMPTY_SNAPSHOT);
  const [queue, setQueue] = useState<PendingDevice[]>([]);
  const [online, setOnline] = useState<boolean | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route | null>(null);

  // Refs hold the latest values for async work that outlives a render.
  const snapshotRef = useRef(snapshot);
  const queueRef = useRef(queue);
  const syncingRef = useRef(false);
  const connectionRef = useRef(connection);
  const routeRef = useRef<Route | null>(null);
  // The vault on this phone, used whenever no server is connected. Opened once, on load.
  const localRef = useRef<LocalVault | null>(null);
  const [phoneLookup, setPhoneLookupState] = useState(true);
  const phoneLookupRef = useRef(true);

  const applyRoute = useCallback((next: Route | null) => {
    routeRef.current = next;
    setRoute(next);
  }, []);

  /**
   * The API at the address where the vault proved itself. `fresh` looks again (each sync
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
    [applyRoute],
  );

  const commitSnapshot = useCallback(async (next: VaultSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
    await store.saveSnapshot(next);
  }, []);

  const commitQueue = useCallback(async (next: PendingDevice[]) => {
    queueRef.current = next;
    setQueue(next);
    await store.saveQueue(next);
  }, []);

  /** Runs a request, keeping `online` in step with whether the server answered. */
  const reach = useCallback(
    async <T,>(work: () => Promise<T>): Promise<T> => {
      try {
        const result = await work();
        setOnline(true);
        return result;
      } catch (err) {
        if (err instanceof NetworkError) {
          setOnline(false);
          applyRoute(null); // look for the vault again next time
        } else if (err instanceof ApiClientError) setOnline(true);
        throw err;
      }
    },
    [applyRoute],
  );

  /** Shows what's in this phone's vault now. */
  const showLocal = useCallback(() => {
    const local = localRef.current;
    if (!local) return;
    const next = local.snapshot();
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  /**
   * The phone's vault when no server is connected, else null. Callers do the change there
   * and `showLocal` afterwards; with a server they fall through to the request.
   */
  const localVault = useCallback((): LocalVault | null => (connectionRef.current ? null : localRef.current), []);

  /** Runs a change on the phone's vault and shows the result. */
  const onPhone = useCallback(
    async <T,>(local: LocalVault, work: (v: LocalVault) => Promise<T>): Promise<T> => {
      try {
        return await work(local);
      } finally {
        showLocal();
      }
    },
    [showLocal],
  );

  const sync = useCallback(async () => {
    if (!connectionRef.current) {
      // Nothing to sync with; Trash still empties on schedule.
      if (localRef.current?.purgeExpired()) showLocal();
      return;
    }
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const api = await ensureApi(true);
      if (queueRef.current.some((q) => q.state === 'waiting')) {
        const result = await reach(() => push(api, queueRef.current));
        await commitQueue(result.queue);
        if (!result.completed) throw new NetworkError();
      }
      await commitSnapshot(await reach(() => pull(api, snapshotRef.current)));
      setLastSyncError(null);
    } catch (err) {
      setLastSyncError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [ensureApi, reach, commitQueue, commitSnapshot, showLocal]);

  // Open the phone's vault, then load the server copy if a server is connected.
  useEffect(() => {
    void (async () => {
      const local = new LocalVault(prepareVaultDb(openDatabaseSync('vault.db')), (n) => Crypto.getRandomBytes(n));
      local.purgeExpired();
      localRef.current = local;
      const prefs = await store.loadPrefs();
      phoneLookupRef.current = prefs.lookupMakerModel;
      setPhoneLookupState(prefs.lookupMakerModel);
      const saved = await store.loadConnection();
      connectionRef.current = saved;
      setConnection(saved);
      if (saved) {
        const [snap, q] = await Promise.all([store.loadSnapshot(), store.loadQueue()]);
        snapshotRef.current = snap;
        queueRef.current = q;
        setSnapshot(snap);
        setQueue(q);
      } else {
        showLocal();
      }
      setStatus('ready');
    })();
  }, [showLocal]);

  // Sync when connected, when the app comes back to the front, and when the network returns.
  useEffect(() => {
    if (!connection) return;
    void sync();
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync();
    });
    const netSub = addNetworkStateListener((state) => {
      if (state.isConnected) void sync();
    });
    return () => {
      appSub.remove();
      netSub.remove();
    };
  }, [connection, sync]);

  const connect = useCallback(
    async (next: Connection) => {
      assertSafeConnection(next);
      const found = await findServer(next, routeDeps);
      if (!found.route) throw notFoundError(found);
      await createApi({ ...next, serverUrl: found.route.url }).getMeta();
      await store.saveConnection(next);
      connectionRef.current = next;
      applyRoute(found.route);
      await commitSnapshot(EMPTY_SNAPSHOT);
      await commitQueue([]);
      setOnline(true);
      setConnection(next);
    },
    [commitSnapshot, commitQueue, applyRoute],
  );

  const setAddress = useCallback(
    async (which: 'home' | 'away', url: string | null): Promise<AddressCheck> => {
      const c = connectionRef.current;
      if (!c) throw new Error('Not connected to PairBasket.');
      const value = url?.trim() ? normalizeServerUrl(url) : null;
      if (which === 'home' && !value) throw new Error('The home address can’t be empty.');
      const next: Connection = which === 'home' ? { ...c, serverUrl: value! } : { ...c, awayUrl: value };
      assertSafeConnection(next);
      // Check just this address. Saved either way: until it proves itself it's never sent the key.
      let check: AddressCheck = 'removed';
      if (value) {
        const found = await findServer({ serverUrl: value, apiKey: c.apiKey }, routeDeps);
        check = found.route
          ? 'verified'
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
      void sync();
      return check;
    },
    [sync, applyRoute],
  );

  /** Removes the server's key and copy from the phone; the phone's own vault shows again. */
  const disconnect = useCallback(async () => {
    await store.clearAll();
    queueRef.current = [];
    setQueue([]);
    connectionRef.current = null;
    applyRoute(null);
    setConnection(null);
    setOnline(null);
    setLastSyncError(null);
    showLocal();
  }, [applyRoute, showLocal]);

  /** Folds one changed device into the copy without waiting for the next sync. */
  const upsertDevice = useCallback(
    async (device: Device) => {
      const others = snapshotRef.current.devices.filter((d) => d.id !== device.id);
      await commitSnapshot({ ...snapshotRef.current, devices: [device, ...others] });
    },
    [commitSnapshot],
  );

  const checkCode = useCallback(
    async (payload: string, protocol?: Protocol): Promise<CheckedCode> => {
      // Decoding happens on the phone, so a bad code is caught even offline. Throws PairingCodeError.
      const local = parsePairingInput(payload, protocol);
      const base: CheckedCode = {
        payload,
        protocol: local.protocol,
        manualCode: local.manualCode,
        qrPayload: local.qrPayload,
        suggestedName: null,
        manufacturer: null,
        serialNumber: local.protocol === 'matter' && local.decoded.kind === 'qr' ? (local.decoded.serialNumber ?? null) : null,
        duplicateDeviceId: null,
        duplicateBlocking: false,
        checkedOnline: false,
      };
      const phone = localVault();
      if (phone) {
        const owner = phone.store.findCodeOwner(local);
        const ids = local.protocol === 'matter' ? lookupIdsFor([{ payload: local.qrPayload ?? local.manualCode }]) : null;
        const names = ids && phoneLookupRef.current ? await lookupDcl(ids.vendorId, ids.productId) : null;
        return {
          ...base,
          suggestedName: names?.productName ?? null,
          manufacturer: names?.vendorName ?? null,
          duplicateDeviceId: owner?.deviceId ?? null,
          duplicateBlocking: owner?.blocking ?? false,
        };
      }
      // The copy on the phone catches most duplicates even offline.
      const digits = local.manualCode.replace(/\D/g, '');
      const owner = snapshotRef.current.devices.find((d) =>
        d.codes.some(
          (c) =>
            c.protocol === local.protocol &&
            ((local.qrPayload && c.qrPayload === local.qrPayload) || c.manualCode.replace(/\D/g, '') === digits),
        ),
      );
      if (owner) {
        base.duplicateDeviceId = owner.id;
        base.duplicateBlocking = !(local.protocol === 'homekit' && !local.qrPayload);
      }
      try {
        const res: ParseResponse = await reach(async () => (await ensureApi()).parse(payload, protocol));
        return {
          ...base,
          suggestedName: res.dcl?.productName ?? null,
          manufacturer: res.dcl?.vendorName ?? null,
          duplicateDeviceId: res.duplicateDeviceId,
          duplicateBlocking: res.duplicateBlocking,
          checkedOnline: true,
        };
      } catch (err) {
        if (
          err instanceof NetworkError ||
          err instanceof UnrecognizedServerError ||
          err instanceof OutdatedServerError
        ) {
          return base;
        }
        throw err;
      }
    },
    [ensureApi, reach, localVault],
  );

  const saveNewDevice = useCallback(
    async (input: CreateDeviceInput, codes: PendingCode[]): Promise<SaveResult> => {
      const phone = localVault();
      if (phone) {
        // As on the server: maker and model from the CSA's list when they weren't typed.
        const ids = lookupIdsFor(input.codes);
        const lookup =
          ids && phoneLookupRef.current && (!input.manufacturer?.trim() || !input.model?.trim())
            ? await lookupDcl(ids.vendorId, ids.productId)
            : null;
        return { kind: 'saved', device: await onPhone(phone, (v) => v.createDevice(input, lookup)) };
      }
      try {
        const device = await reach(async () => (await ensureApi()).createDevice(input));
        await upsertDevice(device);
        return { kind: 'saved', device };
      } catch (err) {
        if (!(err instanceof NetworkError)) throw err;
        const item: PendingDevice = {
          localId: newLocalId(),
          createdAt: new Date().toISOString(),
          input,
          codes,
          state: 'waiting',
        };
        await commitQueue([...queueRef.current, item]);
        return { kind: 'queued', item };
      }
    },
    [ensureApi, reach, upsertDevice, commitQueue, localVault, onPhone],
  );

  const updateDevice = useCallback(
    async (id: string, input: UpdateDeviceInput) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.updateDevice(id, input));
      const device = await reach(async () => (await ensureApi()).updateDevice(id, input));
      await upsertDevice(device);
      return device;
    },
    [ensureApi, reach, upsertDevice, localVault, onPhone],
  );

  const addCode = useCallback(
    async (id: string, payload: string, protocol?: Protocol) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.addCode(id, { payload, protocol }));
      const device = await reach(async () => (await ensureApi()).addCode(id, { payload, protocol }));
      await upsertDevice(device);
      return device;
    },
    [ensureApi, reach, upsertDevice, localVault, onPhone],
  );

  const deleteDevice = useCallback(
    async (id: string) => {
      const phone = localVault();
      if (phone) {
        await onPhone(phone, (v) => v.deleteDevices([id]));
        return;
      }
      await reach(async () => (await ensureApi()).deleteDevice(id));
      await commitSnapshot({
        ...snapshotRef.current,
        devices: snapshotRef.current.devices.filter((d) => d.id !== id),
      });
    },
    [ensureApi, reach, commitSnapshot, localVault, onPhone],
  );

  const listTrash = useCallback(async () => {
    const phone = localVault();
    if (phone) return phone.listTrash();
    const [items, meta] = await reach(async () => {
      const api = await ensureApi();
      return Promise.all([api.listTrash(), api.getMeta()]);
    });
    return { items, retentionDays: meta.trashRetentionDays };
  }, [ensureApi, reach, localVault]);

  const restoreDevice = useCallback(
    async (id: string) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.restoreDevice(id));
      const device = await reach(async () => (await ensureApi()).restoreDevice(id));
      await upsertDevice(device);
      return device;
    },
    [ensureApi, reach, upsertDevice, localVault, onPhone],
  );

  const purgeDevice = useCallback(
    async (id: string) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.purgeDevice(id));
      await reach(async () => (await ensureApi()).purgeDevice(id));
    },
    [ensureApi, reach, localVault, onPhone],
  );

  const emptyTrash = useCallback(async () => {
    const phone = localVault();
    if (phone) return onPhone(phone, (v) => v.emptyTrash());
    const { purged } = await reach(async () => (await ensureApi()).emptyTrash());
    return purged;
  }, [ensureApi, reach, localVault, onPhone]);

  /**
   * Re-reads what changed on the server into the offline copy, after a change that touches
   * several devices. If that fails the change is still saved; the next sync catches up.
   */
  const refreshCopy = useCallback(async () => {
    try {
      const api = await ensureApi();
      await commitSnapshot(await reach(() => pull(api, snapshotRef.current)));
    } catch {
      // see above
    }
  }, [ensureApi, reach, commitSnapshot]);

  const bulkUpdate = useCallback(
    async (ids: string[], changes: BulkUpdateInput) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.bulkUpdate(ids, changes));
      const { updated } = await reach(async () => (await ensureApi()).bulkUpdateDevices(ids, changes));
      await refreshCopy();
      return updated;
    },
    [ensureApi, reach, refreshCopy, localVault, onPhone],
  );

  const bulkDelete = useCallback(
    async (ids: string[]) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.deleteDevices(ids));
      const { deleted } = await reach(async () => (await ensureApi()).bulkDeleteDevices(ids));
      const gone = new Set(ids);
      await commitSnapshot({
        ...snapshotRef.current,
        devices: snapshotRef.current.devices.filter((d) => !gone.has(d.id)),
      });
      return deleted;
    },
    [ensureApi, reach, commitSnapshot, localVault, onPhone],
  );

  const restoreDevices = useCallback(
    async (ids: string[]) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.restoreDevices(ids));
      const result = await reach(async () => (await ensureApi()).restoreDevices(ids));
      if (result.restored.length) await refreshCopy();
      return result;
    },
    [ensureApi, reach, refreshCopy, localVault, onPhone],
  );

  const mergeDevices = useCallback(
    async (targetId: string, sourceIds: string[]) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.mergeDevices(targetId, sourceIds));
      const merged = await reach(async () => (await ensureApi()).mergeDevices(targetId, sourceIds));
      const gone = new Set(sourceIds);
      const others = snapshotRef.current.devices.filter((d) => !gone.has(d.id) && d.id !== merged.id);
      await commitSnapshot({ ...snapshotRef.current, devices: [merged, ...others] });
      return merged;
    },
    [ensureApi, reach, commitSnapshot, localVault, onPhone],
  );

  const createArea = useCallback(
    async (name: string) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.createArea(name));
      const area = await reach(async () => (await ensureApi()).createArea(name));
      await commitSnapshot({ ...snapshotRef.current, areas: [...snapshotRef.current.areas, area] });
      return area.id;
    },
    [ensureApi, reach, commitSnapshot, localVault, onPhone],
  );

  const createCategory = useCallback(
    async (name: string) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.createCategory(name));
      const category = await reach(async () => (await ensureApi()).createCategory(name));
      await commitSnapshot({ ...snapshotRef.current, categories: [...snapshotRef.current.categories, category] });
      return category.id;
    },
    [ensureApi, reach, commitSnapshot, localVault, onPhone],
  );
  const renameListItem = useCallback(
    async (kind: ListKind, id: string, name: string) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.renameListItem(kind, id, name));
      const result = await reach(async () => {
        const api = await ensureApi();
        if (kind === 'areas') return { ...(await api.renameArea(id, name)), merged: false };
        if (kind === 'categories') return { ...(await api.renameCategory(id, name)), merged: false };
        return api.renameTag(id, name);
      });
      // Devices carry tag names, and a merge moves devices: re-read what changed.
      await refreshCopy();
      return { name: result.name, merged: result.merged };
    },
    [ensureApi, reach, refreshCopy, localVault, onPhone],
  );

  const deleteListItem = useCallback(
    async (kind: ListKind, id: string) => {
      const phone = localVault();
      if (phone) return onPhone(phone, (v) => v.deleteListItem(kind, id));
      await reach(async () => {
        const api = await ensureApi();
        if (kind === 'areas') return api.deleteArea(id);
        if (kind === 'categories') return api.deleteCategory(id);
        return api.deleteTag(id);
      });
      await refreshCopy();
    },
    [ensureApi, reach, refreshCopy, localVault, onPhone],
  );

  const getServerSettings = useCallback(
    async () => reach(async () => (await ensureApi()).getSettings()),
    [ensureApi, reach],
  );

  const updateServerSettings = useCallback(
    async (changes: { dclLookupEnabled?: boolean }) => reach(async () => (await ensureApi()).updateSettings(changes)),
    [ensureApi, reach],
  );
  const listBackups = useCallback(async () => reach(async () => (await ensureApi()).listBackups()), [ensureApi, reach]);

  const backUpNow = useCallback(async () => reach(async () => (await ensureApi()).runBackupNow()), [ensureApi, reach]);

  const restoreBackup = useCallback(
    async (bundle: unknown, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }) => {
      const phone = localVault();
      if (phone) return opts.dryRun ? phone.importBundle(bundle, opts) : onPhone(phone, (v) => v.importBundle(bundle, opts));
      const summary = await reach(async () => (await ensureApi()).importBundle(bundle, opts));
      if (!opts.dryRun) await refreshCopy();
      return summary;
    },
    [ensureApi, reach, refreshCopy, localVault, onPhone],
  );

  const shareServerFile = useCallback(
    async (path: string, filename: string, mimeType: string) => {
      const api = await ensureApi();
      await reach(() => downloadAndShare(api.authorized(path), filename, mimeType));
    },
    [ensureApi, reach],
  );



  const sharePhoneCopy = useCallback(async (format: 'json' | 'csv') => {
    const phone = localRef.current;
    if (!phone) throw new Error('The vault isn’t open yet.');
    const file = phone.exportFile(format, Constants.expoConfig?.version ?? 'mobile');
    await shareTextFile(file.text, file.filename, file.mimeType);
  }, []);

  const setPhoneLookup = useCallback(async (on: boolean) => {
    phoneLookupRef.current = on;
    setPhoneLookupState(on);
    await store.savePrefs({ lookupMakerModel: on });
  }, []);

  const removeQueued = useCallback(
    async (localId: string) => {
      await commitQueue(queueRef.current.filter((q) => q.localId !== localId));
    },
    [commitQueue],
  );

  const addQueuedToExisting = useCallback(
    async (localId: string) => {
      const item = queueRef.current.find((q) => q.localId === localId);
      if (!item?.existingDeviceId) return null;
      const device = await reach(async () => addToExisting(await ensureApi(), item, item.existingDeviceId!));
      if (device) await upsertDevice(device);
      await commitQueue(queueRef.current.filter((q) => q.localId !== localId));
      return device;
    },
    [ensureApi, reach, upsertDevice, commitQueue],
  );

  const value = useMemo<VaultContextValue>(
    () => ({
      status,
      mode: connection ? 'server' : 'local',
      connection,
      route,
      snapshot,
      queue,
      online,
      syncing,
      lastSyncError,
      connect,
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
      updateServerSettings,
      listBackups,
      backUpNow,
      restoreBackup,
      shareServerFile,
      sharePhoneCopy,
      phoneLookup,
      setPhoneLookup,
      removeQueued,
      addQueuedToExisting,
    }),
    [
      status,
      connection,
      route,
      snapshot,
      queue,
      online,
      syncing,
      lastSyncError,
      connect,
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
      updateServerSettings,
      listBackups,
      backUpNow,
      restoreBackup,
      shareServerFile,
      sharePhoneCopy,
      phoneLookup,
      setPhoneLookup,
      removeQueued,
      addQueuedToExisting,
    ],
  );

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}
