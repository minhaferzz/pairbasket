import { parsePairingInput, type Device, type ParseResponse, type Protocol } from '@mattervault/shared';
import { addNetworkStateListener } from 'expo-network';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import {
  ApiClientError,
  NetworkError,
  assertSafeConnection,
  createApi,
  type Api,
  type Connection,
  type CreateDeviceInput,
  type UpdateDeviceInput,
} from './lib/api';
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

type Status = 'loading' | 'disconnected' | 'ready';

/** What a scanned or typed code turned out to be, checked on the phone and, if reachable, the server. */
export interface CheckedCode {
  payload: string;
  protocol: Protocol;
  manualCode: string;
  qrPayload: string | null;
  /** From the server's vendor/product lookup; null offline. */
  suggestedName: string | null;
  manufacturer: string | null;
  /** A saved device that already holds this code. */
  duplicateDeviceId: string | null;
  duplicateBlocking: boolean;
  checkedOnline: boolean;
}

export type SaveResult = { kind: 'saved'; device: Device } | { kind: 'queued'; item: PendingDevice };

interface VaultContextValue {
  status: Status;
  connection: Connection | null;
  snapshot: VaultSnapshot;
  queue: PendingDevice[];
  /** Whether the last request reached the server. Null until the first attempt. */
  online: boolean | null;
  syncing: boolean;
  lastSyncError: string | null;
  connect: (connection: Connection) => Promise<void>;
  disconnect: () => Promise<void>;
  sync: () => Promise<void>;
  checkCode: (payload: string, protocol?: Protocol) => Promise<CheckedCode>;
  saveNewDevice: (input: CreateDeviceInput, codes: PendingCode[]) => Promise<SaveResult>;
  updateDevice: (id: string, input: UpdateDeviceInput) => Promise<Device>;
  addCode: (id: string, payload: string, protocol?: Protocol) => Promise<Device>;
  deleteDevice: (id: string) => Promise<void>;
  createArea: (name: string) => Promise<string>;
  createCategory: (name: string) => Promise<string>;
  removeQueued: (localId: string) => Promise<void>;
  addQueuedToExisting: (localId: string) => Promise<Device | null>;
}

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

  // Refs hold the latest values for async work that outlives a render.
  const snapshotRef = useRef(snapshot);
  const queueRef = useRef(queue);
  const syncingRef = useRef(false);
  const api = useMemo<Api | null>(() => (connection ? createApi(connection) : null), [connection]);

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
  const reach = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    try {
      const result = await work();
      setOnline(true);
      return result;
    } catch (err) {
      if (err instanceof NetworkError) setOnline(false);
      else if (err instanceof ApiClientError) setOnline(true);
      throw err;
    }
  }, []);

  const sync = useCallback(async () => {
    if (!api || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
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
  }, [api, reach, commitQueue, commitSnapshot]);

  // Load what's on the phone, then try the server.
  useEffect(() => {
    void (async () => {
      const [saved, snap, q] = await Promise.all([store.loadConnection(), store.loadSnapshot(), store.loadQueue()]);
      snapshotRef.current = snap;
      queueRef.current = q;
      setSnapshot(snap);
      setQueue(q);
      setConnection(saved);
      setStatus(saved ? 'ready' : 'disconnected');
    })();
  }, []);

  // Sync when connected, when the app comes back to the front, and when the network returns.
  useEffect(() => {
    if (!api) return;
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
  }, [api, sync]);

  const connect = useCallback(
    async (next: Connection) => {
      assertSafeConnection(next);
      const probe = createApi(next);
      await probe.getMeta(); // throws if unreachable or the key is wrong
      await store.saveConnection(next);
      await commitSnapshot(EMPTY_SNAPSHOT);
      await commitQueue([]);
      setOnline(true);
      setConnection(next);
      setStatus('ready');
    },
    [commitSnapshot, commitQueue]
  );

  const disconnect = useCallback(async () => {
    await store.clearAll();
    snapshotRef.current = EMPTY_SNAPSHOT;
    queueRef.current = [];
    setSnapshot(EMPTY_SNAPSHOT);
    setQueue([]);
    setConnection(null);
    setOnline(null);
    setStatus('disconnected');
  }, []);

  const requireApi = useCallback((): Api => {
    if (!api) throw new Error('Not connected to a vault.');
    return api;
  }, [api]);

  /** Folds one changed device into the copy without waiting for the next sync. */
  const upsertDevice = useCallback(
    async (device: Device) => {
      const others = snapshotRef.current.devices.filter((d) => d.id !== device.id);
      await commitSnapshot({ ...snapshotRef.current, devices: [device, ...others] });
    },
    [commitSnapshot]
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
        duplicateDeviceId: null,
        duplicateBlocking: false,
        checkedOnline: false,
      };
      // The copy on the phone catches most duplicates even offline.
      const digits = local.manualCode.replace(/\D/g, '');
      const owner = snapshotRef.current.devices.find((d) =>
        d.codes.some(
          (c) =>
            c.protocol === local.protocol &&
            ((local.qrPayload && c.qrPayload === local.qrPayload) || c.manualCode.replace(/\D/g, '') === digits)
        )
      );
      if (owner) {
        base.duplicateDeviceId = owner.id;
        base.duplicateBlocking = !(local.protocol === 'homekit' && !local.qrPayload);
      }
      if (!api) return base;
      try {
        const res: ParseResponse = await reach(() => api.parse(payload, protocol));
        return {
          ...base,
          suggestedName: res.dcl?.productName ?? null,
          manufacturer: res.dcl?.vendorName ?? null,
          duplicateDeviceId: res.duplicateDeviceId,
          duplicateBlocking: res.duplicateBlocking,
          checkedOnline: true,
        };
      } catch (err) {
        if (err instanceof NetworkError) return base;
        throw err;
      }
    },
    [api, reach]
  );

  const saveNewDevice = useCallback(
    async (input: CreateDeviceInput, codes: PendingCode[]): Promise<SaveResult> => {
      const a = requireApi();
      try {
        const device = await reach(() => a.createDevice(input));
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
    [requireApi, reach, upsertDevice, commitQueue]
  );

  const updateDevice = useCallback(
    async (id: string, input: UpdateDeviceInput) => {
      const a = requireApi();
      const device = await reach(() => a.updateDevice(id, input));
      await upsertDevice(device);
      return device;
    },
    [requireApi, reach, upsertDevice]
  );

  const addCode = useCallback(
    async (id: string, payload: string, protocol?: Protocol) => {
      const a = requireApi();
      const device = await reach(() => a.addCode(id, { payload, protocol }));
      await upsertDevice(device);
      return device;
    },
    [requireApi, reach, upsertDevice]
  );

  const deleteDevice = useCallback(
    async (id: string) => {
      const a = requireApi();
      await reach(() => a.deleteDevice(id));
      await commitSnapshot({
        ...snapshotRef.current,
        devices: snapshotRef.current.devices.filter((d) => d.id !== id),
      });
    },
    [requireApi, reach, commitSnapshot]
  );

  const createArea = useCallback(
    async (name: string) => {
      const area = await reach(() => requireApi().createArea(name));
      await commitSnapshot({ ...snapshotRef.current, areas: [...snapshotRef.current.areas, area] });
      return area.id;
    },
    [requireApi, reach, commitSnapshot]
  );

  const createCategory = useCallback(
    async (name: string) => {
      const category = await reach(() => requireApi().createCategory(name));
      await commitSnapshot({ ...snapshotRef.current, categories: [...snapshotRef.current.categories, category] });
      return category.id;
    },
    [requireApi, reach, commitSnapshot]
  );

  const removeQueued = useCallback(
    async (localId: string) => {
      await commitQueue(queueRef.current.filter((q) => q.localId !== localId));
    },
    [commitQueue]
  );

  const addQueuedToExisting = useCallback(
    async (localId: string) => {
      const item = queueRef.current.find((q) => q.localId === localId);
      if (!item?.existingDeviceId) return null;
      const device = await reach(() => addToExisting(requireApi(), item, item.existingDeviceId!));
      if (device) await upsertDevice(device);
      await commitQueue(queueRef.current.filter((q) => q.localId !== localId));
      return device;
    },
    [requireApi, reach, upsertDevice, commitQueue]
  );

  const value = useMemo<VaultContextValue>(
    () => ({
      status,
      connection,
      snapshot,
      queue,
      online,
      syncing,
      lastSyncError,
      connect,
      disconnect,
      sync,
      checkCode,
      saveNewDevice,
      updateDevice,
      addCode,
      deleteDevice,
      createArea,
      createCategory,
      removeQueued,
      addQueuedToExisting,
    }),
    [
      status,
      connection,
      snapshot,
      queue,
      online,
      syncing,
      lastSyncError,
      connect,
      disconnect,
      sync,
      checkCode,
      saveNewDevice,
      updateDevice,
      addCode,
      deleteDevice,
      createArea,
      createCategory,
      removeQueued,
      addQueuedToExisting,
    ]
  );

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}
