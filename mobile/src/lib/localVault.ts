import {
  ApiClientError,
  VaultError,
  VaultStore,
  buildCodesCsv,
  uuidv7,
  type Area,
  type Category,
  type Device,
  type DeviceFields,
  type ImportSummary,
  type PairingCodeInput,
  type RandomBytes,
  type SqlDb,
  type Tag,
  type RestoreResponse,
  type TrashedDevice,
} from '@pairbasket/shared';

import { type BulkUpdateInput, type CreateDeviceInput, type UpdateDeviceInput } from './api';
import { PhotoStore, type PhotoFiles } from './photos';
import { ALL_DEVICE_FIELDS, SyncEngine, deviceFields, type NewOp } from './syncEngine';

/** Days a deleted device stays in this phone's Trash, as on the server by default. */
export const LOCAL_TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ListKind = 'areas' | 'categories' | 'tags';

/** What the screens show: the vault's devices and lists. */
export interface VaultSnapshot {
  devices: Device[];
  areas: Area[];
  categories: Category[];
  tags: Tag[];
  /** Devices in this phone's Trash. */
  trashCount: number;
}

export const EMPTY_SNAPSHOT: VaultSnapshot = { devices: [], areas: [], categories: [], tags: [], trashCount: 0 };

/** The store's refusal, as the same error the server's answer becomes, so screens handle both alike. */
function asApiError(err: unknown): unknown {
  if (err instanceof VaultError) return new ApiClientError(err.status, err.code, err.message, err.details ?? {});
  return err;
}

/** The device fields an edit touched, in sync's names. */
function touched(input: UpdateDeviceInput | BulkUpdateInput): (keyof DeviceFields)[] {
  const keys: (keyof DeviceFields)[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (key === 'tagNames' || key === 'addTags') keys.push('tagIds');
    else if ((ALL_DEVICE_FIELDS as readonly string[]).includes(key)) keys.push(key as keyof DeviceFields);
  }
  return [...new Set(keys)];
}

/**
 * The vault on this phone: every change is saved here first, with or without a server. While
 * a server is connected, each change is also recorded for the next sync, in the same
 * transaction, with only the fields it touched.
 */
export class LocalVault {
  readonly store: VaultStore;
  readonly sync: SyncEngine;
  readonly photos: PhotoStore;
  private readonly db: SqlDb;

  constructor(db: SqlDb, randomBytes: RandomBytes, exec: (sql: string) => void, files: PhotoFiles) {
    const newId = () => uuidv7(randomBytes);
    this.db = db;
    this.store = new VaultStore(db, { newId });
    this.sync = new SyncEngine(db, exec, newId);
    this.photos = new PhotoStore(db, files);
  }

  /**
   * Runs a change and records its ops, together. Tags a change created on the way (a new
   * tag name typed on a device) are recorded first, so the server has them when the device
   * arrives. The store's refusals become ApiClientError.
   */
  private change<T>(work: () => { value: T; ops: NewOp[] }): Promise<T> {
    try {
      const value = this.db.transaction(() => {
        const tagsBefore = new Set(this.store.listTags().map((t) => t.id));
        const { value, ops } = work();
        const newTags: NewOp[] = this.store
          .listTags()
          .filter((t) => !tagsBefore.has(t.id))
          .map((t) => ({ kind: 'tag', op: 'upsert', id: t.id, fields: { name: t.name } }));
        this.sync.record([...newTags, ...ops]);
        return value;
      });
      return Promise.resolve(value);
    } catch (err) {
      return Promise.reject(asApiError(err));
    }
  }

  private read<T>(work: () => T): Promise<T> {
    try {
      return Promise.resolve(work());
    } catch (err) {
      return Promise.reject(asApiError(err));
    }
  }

  /** Everything the screens show, read fresh from the database. */
  snapshot(): VaultSnapshot {
    return {
      devices: this.store.listDevices(),
      areas: this.store.listAreas(),
      categories: this.store.listCategories(),
      tags: this.store.listTags(),
      trashCount: this.store.listTrash().length,
    };
  }

  /**
   * Clears devices out of Trash once their retention has passed. Returns how many went. With
   * a server, the server empties its Trash on its own schedule and the deletions come back
   * with the next sync, so the phone leaves it alone.
   */
  purgeExpired(now = Date.now()): number {
    if (this.sync.recording) return 0;
    const olderThan = new Date(now - LOCAL_TRASH_RETENTION_DAYS * DAY_MS).toISOString();
    const purged = this.store.purge({ olderThan }).length;
    if (purged) this.photos.sweep();
    return purged;
  }

  private deviceOp(device: Device, keys: readonly (keyof DeviceFields)[]): NewOp {
    return { kind: 'device', op: 'upsert', id: device.id, fields: deviceFields(device, keys) };
  }

  createDevice(input: CreateDeviceInput, lookup?: { vendorName: string | null; productName: string | null } | null) {
    return this.change(() => {
      const device = this.store.createDevice(input, { lookup });
      return { value: device, ops: [this.deviceOp(device, ALL_DEVICE_FIELDS)] };
    });
  }

  updateDevice(id: string, input: UpdateDeviceInput) {
    return this.change(() => {
      const device = this.store.updateDevice(id, input);
      const fields = deviceFields(device, touched(input));
      // External ids go as the changes made, so an id the server has that the phone hasn't
      // heard of yet isn't forgotten.
      if (input.external) fields.external = input.external;
      return { value: device, ops: [{ kind: 'device', op: 'upsert', id: device.id, fields }] };
    });
  }

  addCode(id: string, input: PairingCodeInput) {
    return this.change(() => {
      const device = this.store.addCode(id, input);
      return { value: device, ops: [this.deviceOp(device, ['codes'])] };
    });
  }

  /** Every device's ids in other systems, as kept on this phone, by device. */
  externalIdsSnapshot(): Map<string, { source: string; id: string }[]> {
    const devices = [...this.store.listDevices(), ...this.store.listTrash()].filter((d) => d.external.length);
    return new Map(devices.map((d) => [d.id, d.external.map((e) => ({ source: e.source, id: e.id }))]));
  }

  /**
   * After a full pull from a server that has just started keeping ids in other systems: records,
   * to send, the ids from a snapshot taken before it that the server's copy has no id for from
   * that system. Those are links made here while the server ignored them. An id the server has
   * from that system, set on the web meanwhile, is left as it is. Returns how many devices.
   */
  sendMissingExternalIds(snapshot: ReadonlyMap<string, readonly { source: string; id: string }[]>): number {
    const ops: NewOp[] = [];
    for (const [deviceId, ids] of snapshot) {
      const device = this.store.getDevice(deviceId, { includeDeleted: true });
      if (!device) continue;
      const missing = ids.filter((e) => !device.external.some((s) => s.source === e.source));
      if (missing.length === 0) continue;
      // Kept here too, until the server's copy comes back with them.
      this.store.applyExternalChanges(deviceId, missing);
      ops.push({ kind: 'device', op: 'upsert', id: deviceId, fields: { external: missing } });
    }
    if (ops.length) this.sync.record(ops);
    return ops.length;
  }

  deleteDevices(ids: string[]) {
    return this.change(() => {
      const moved = this.store.softDelete(ids);
      return { value: moved.length, ops: moved.map((id): NewOp => ({ kind: 'device', op: 'delete', id })) };
    });
  }

  listTrash(): Promise<{ items: TrashedDevice[]; retentionDays: number }> {
    return this.read(() => ({
      items: this.store.listTrash().map((d) => ({
        ...d,
        deletedAt: d.deletedAt!,
        purgeAt: new Date(Date.parse(d.deletedAt!) + LOCAL_TRASH_RETENTION_DAYS * DAY_MS).toISOString(),
      })),
      retentionDays: LOCAL_TRASH_RETENTION_DAYS,
    }));
  }

  /** Brings a device back. Refused (DUPLICATE_PAYLOAD) while a live device has its code. */
  restoreDevice(id: string): Promise<Device> {
    return this.change(() => {
      const result = this.store.restore(id);
      if (result.ok) return { value: this.store.getDevice(id)!, ops: [{ kind: 'device', op: 'restore', id }] };
      if (result.reason === 'duplicate') {
        throw new VaultError(
          'DUPLICATE_PAYLOAD',
          'Another device already uses this pairing code, so this one cannot be restored. Delete or edit that device first.',
          { existingDeviceId: result.existingDeviceId }
        );
      }
      throw new VaultError('NOT_FOUND', 'Device is not in Trash');
    });
  }

  restoreDevices(ids: string[]): Promise<RestoreResponse> {
    return this.change(() => {
      const result = this.store.restoreMany(ids);
      return { value: result, ops: result.restored.map((id): NewOp => ({ kind: 'device', op: 'restore', id })) };
    });
  }

  purgeDevice(id: string) {
    return this.change(() => {
      if (this.store.purge({ ids: [id] }).length === 0) throw new VaultError('NOT_FOUND', 'Device is not in Trash');
      this.photos.sweep();
      return { value: undefined, ops: [{ kind: 'device', op: 'purge', id }] };
    });
  }

  emptyTrash() {
    return this.change(() => {
      const purged = this.store.purge();
      this.photos.sweep();
      return { value: purged.length, ops: purged.map((p): NewOp => ({ kind: 'device', op: 'purge', id: p.id })) };
    });
  }

  bulkUpdate(ids: string[], changes: BulkUpdateInput) {
    return this.change(() => {
      const updated = this.store.bulkUpdate(ids, changes);
      const keys = touched(changes);
      const ops = ids
        .map((id) => this.store.getDevice(id))
        .filter((d): d is Device => Boolean(d))
        .map((d) => this.deviceOp(d, keys));
      return { value: updated, ops };
    });
  }

  /**
   * One device with every selected device's codes. Its sticker photo, if it has none, comes
   * from the others: here with no server, on the server (then the next sync) with one.
   */
  async mergeDevices(targetId: string, sourceIds: string[]) {
    const merged = await this.change(() => {
      const device = this.store.mergeDevices(targetId, sourceIds);
      return { value: device, ops: [{ kind: 'device', op: 'merge', id: targetId, sourceIds }] };
    });
    if (!this.sync.recording) await this.photos.adopt(targetId, sourceIds);
    return merged;
  }

  createArea(name: string) {
    return this.change(() => {
      const area = this.store.createArea({ name });
      return {
        value: area.id,
        ops: [
          {
            kind: 'area',
            op: 'upsert',
            id: area.id,
            fields: { name: area.name, floor: null, icon: null, sortOrder: area.sortOrder },
          },
        ],
      };
    });
  }

  createCategory(name: string) {
    return this.change(() => {
      const category = this.store.createCategory({ name });
      return {
        value: category.id,
        ops: [
          { kind: 'category', op: 'upsert', id: category.id, fields: { name: category.name, icon: null, color: null } },
        ],
      };
    });
  }

  renameListItem(kind: ListKind, id: string, name: string) {
    return this.change(() => {
      if (kind === 'areas') {
        const area = this.store.updateArea(id, { name });
        return {
          value: { name: area.name, merged: false },
          ops: [{ kind: 'area', op: 'upsert', id, fields: { name: area.name } }],
        };
      }
      if (kind === 'categories') {
        const category = this.store.updateCategory(id, { name });
        return {
          value: { name: category.name, merged: false },
          ops: [{ kind: 'category', op: 'upsert', id, fields: { name: category.name } }],
        };
      }
      // Renaming onto another tag's name merges them; the server does the same with this op.
      const tag = this.store.renameTag(id, { name });
      return {
        value: { name: tag.name, merged: tag.merged },
        ops: [{ kind: 'tag', op: 'upsert', id, fields: { name } }],
      };
    });
  }

  deleteListItem(kind: ListKind, id: string) {
    return this.change(() => {
      if (kind === 'areas') this.store.deleteArea(id);
      else if (kind === 'categories') this.store.deleteCategory(id);
      else this.store.deleteTag(id);
      const syncKind = kind === 'areas' ? 'area' : kind === 'categories' ? 'category' : 'tag';
      return { value: undefined, ops: [{ kind: syncKind, op: 'delete', id }] };
    });
  }

  /**
   * Restores a backup file into this phone's vault. Throws for a file that isn't an export.
   * (With a server connected, the app restores on the server and pulls everything instead.)
   */
  importBundle(bundle: unknown, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }): Promise<ImportSummary> {
    return this.read(() => {
      try {
        return this.store.importBundle(bundle, opts);
      } catch (err) {
        // The file's shape is checked first; a JSON file that isn't an export fails there.
        if (err instanceof Error && err.name === 'ZodError') {
          throw new Error('That file isn’t a PairBasket backup. Choose a .json file made by Download a copy.');
        }
        throw err;
      }
    });
  }

  exportBundle(appVersion: string) {
    return this.store.exportBundle(appVersion);
  }

  /** A copy of the vault as a file: the backup (.json, restorable) or a spreadsheet (.csv). */
  exportFile(format: 'json' | 'csv', appVersion: string, today = new Date().toISOString().slice(0, 10)) {
    const bundle = this.store.exportBundle(appVersion);
    return format === 'json'
      ? {
          text: `${JSON.stringify(bundle, null, 2)}\n`,
          filename: `pairbasket-export-${today}.json`,
          mimeType: 'application/json',
        }
      : { text: buildCodesCsv(bundle), filename: `pairbasket-codes-${today}.csv`, mimeType: 'text/csv' };
  }
}
