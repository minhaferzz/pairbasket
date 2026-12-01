import type { Area, Category, Device, Protocol, Tag } from '@mattervault/shared';

import { ApiClientError, NetworkError, type Api, type CreateDeviceInput } from './api';

/** The phone's copy of the vault: read-only while offline. */
export interface VaultSnapshot {
  devices: Device[];
  areas: Area[];
  categories: Category[];
  tags: Tag[];
  /** When this copy was last refreshed from the server (phone clock). */
  syncedAt: string | null;
}

export const EMPTY_SNAPSHOT: VaultSnapshot = { devices: [], areas: [], categories: [], tags: [], syncedAt: null };

/** A code as shown before the server has seen it, decoded on the phone. */
export interface PendingCode {
  protocol: Protocol;
  manualCode: string;
  qrPayload: string | null;
}

/**
 * A device saved while the server couldn't be reached. It waits here until the next sync,
 * and stays visible (and copyable) in the device list meanwhile.
 */
export interface PendingDevice {
  localId: string;
  createdAt: string;
  input: CreateDeviceInput;
  codes: PendingCode[];
  /** waiting: not sent yet. duplicate: the server already has one of its codes. invalid: refused. */
  state: 'waiting' | 'duplicate' | 'invalid';
  message?: string;
  /** For a duplicate: the saved device that already holds the code. */
  existingDeviceId?: string;
}

type SyncApi = Pick<Api, 'getMeta' | 'listDevices' | 'listAreas' | 'listCategories' | 'listTags' | 'createDevice' | 'addCode'>;

/** The newest change the copy holds: the cursor for asking the server what changed since. */
export function latestUpdate(devices: Device[]): string | undefined {
  let latest: string | undefined;
  for (const d of devices) if (!latest || d.updatedAt > latest) latest = d.updatedAt;
  return latest;
}

/** Folds a delta into the copy: changed devices replace their old version, trashed ones leave. */
export function applyDelta(devices: Device[], delta: Device[]): Device[] {
  const byId = new Map(devices.map((d) => [d.id, d]));
  for (const d of delta) {
    if (d.deletedAt) byId.delete(d.id);
    else byId.set(d.id, d);
  }
  return [...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Refreshes the copy. Devices come as a delta when the copy already has some (only what
 * changed, including deletions); areas, categories and tags are small and come whole.
 * A copy older than the server's Trash retention gets everything again: a device deleted
 * and purged meanwhile no longer appears in any delta, so it would otherwise linger here.
 */
export async function pull(api: SyncApi, snapshot: VaultSnapshot, now = new Date()): Promise<VaultSnapshot> {
  const meta = await api.getMeta();
  const stale =
    !snapshot.syncedAt || now.getTime() - Date.parse(snapshot.syncedAt) > (meta.trashRetentionDays - 1) * DAY_MS;
  const since = !stale && snapshot.devices.length ? latestUpdate(snapshot.devices) : undefined;
  const [delta, areas, categories, tags] = await Promise.all([
    api.listDevices(since),
    api.listAreas(),
    api.listCategories(),
    api.listTags(),
  ]);
  return {
    devices: since ? applyDelta(snapshot.devices, delta) : applyDelta([], delta),
    areas,
    categories,
    tags,
    syncedAt: now.toISOString(),
  };
}

export interface PushResult {
  queue: PendingDevice[];
  created: Device[];
  /** False when the server stopped answering partway: the rest waits for the next sync. */
  completed: boolean;
}

/**
 * Sends waiting devices one at a time, oldest first. A code the server already has is
 * never saved twice: the item is marked as a duplicate for the person to resolve. That also
 * makes a retry safe if the app stopped after the server saved one but before it was
 * taken off the queue.
 */
export async function push(api: SyncApi, queue: PendingDevice[]): Promise<PushResult> {
  const remaining: PendingDevice[] = [];
  const created: Device[] = [];
  let completed = true;
  for (const [index, item] of queue.entries()) {
    if (item.state !== 'waiting') {
      remaining.push(item);
      continue;
    }
    try {
      created.push(await api.createDevice(item.input));
    } catch (err) {
      if (err instanceof NetworkError) {
        remaining.push(...queue.slice(index));
        completed = false;
        break;
      }
      if (err instanceof ApiClientError && err.code === 'DUPLICATE_PAYLOAD') {
        const existing = err.details.existingDeviceId;
        remaining.push({
          ...item,
          state: 'duplicate',
          message: 'Already saved in your vault.',
          existingDeviceId: typeof existing === 'string' ? existing : undefined,
        });
      } else {
        remaining.push({
          ...item,
          state: 'invalid',
          message: err instanceof Error ? err.message : 'The server refused this device.',
        });
      }
    }
  }
  return { queue: remaining, created, completed };
}

/**
 * Resolves a duplicate by adding the queued device's codes to the saved one. Codes it
 * already has are skipped; the queued item's other details (name, area) are not copied.
 */
export async function addToExisting(api: SyncApi, item: PendingDevice, deviceId: string): Promise<Device | null> {
  let latest: Device | null = null;
  for (const code of item.input.codes) {
    try {
      latest = await api.addCode(deviceId, code);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'DUPLICATE_PAYLOAD') continue;
      throw err;
    }
  }
  return latest;
}

let counter = 0;
export function newLocalId(now = Date.now()): string {
  counter += 1;
  return `local-${now.toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
