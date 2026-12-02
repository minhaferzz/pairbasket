import {
  VaultError,
  buildCodesCsv,
  VaultStore,
  uuidv7,
  type Device,
  type ImportSummary,
  type PairingCodeInput,
  type RandomBytes,
  type SqlDb,
} from '@pairbasket/shared';

import {
  ApiClientError,
  type BulkUpdateInput,
  type CreateDeviceInput,
  type RestoreResult,
  type TrashedDevice,
  type UpdateDeviceInput,
} from './api';
import type { VaultSnapshot } from './sync';

/** Days a deleted device stays in this phone's Trash, as on the server by default. */
export const LOCAL_TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ListKind = 'areas' | 'categories' | 'tags';

/** The store's refusal, as the same error the server's answer becomes, so screens handle both alike. */
function asApiError(err: unknown): unknown {
  if (err instanceof VaultError) return new ApiClientError(err.status, err.code, err.message, err.details ?? {});
  return err;
}

/** The vault on this phone: every change is saved here first, and works with no server. */
export class LocalVault {
  readonly store: VaultStore;

  constructor(db: SqlDb, randomBytes: RandomBytes) {
    this.store = new VaultStore(db, { newId: () => uuidv7(randomBytes) });
  }

  /** Runs a store call, turning its refusals into ApiClientError. */
  private act<T>(work: () => T): Promise<T> {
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
      syncedAt: null,
    };
  }

  /** Clears devices out of Trash once their retention has passed. Returns how many went. */
  purgeExpired(now = Date.now()): number {
    const olderThan = new Date(now - LOCAL_TRASH_RETENTION_DAYS * DAY_MS).toISOString();
    return this.store.purge({ olderThan }).length;
  }

  createDevice(input: CreateDeviceInput, lookup?: { vendorName: string | null; productName: string | null } | null) {
    return this.act(() => this.store.createDevice(input, { lookup }));
  }

  updateDevice(id: string, input: UpdateDeviceInput) {
    return this.act(() => this.store.updateDevice(id, input));
  }

  addCode(id: string, input: PairingCodeInput) {
    return this.act(() => this.store.addCode(id, input));
  }

  deleteDevices(ids: string[]) {
    return this.act(() => this.store.softDelete(ids).length);
  }

  listTrash(): Promise<{ items: TrashedDevice[]; retentionDays: number }> {
    return this.act(() => ({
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
    return this.act(() => {
      const result = this.store.restore(id);
      if (result.ok) return this.store.getDevice(id)!;
      if (result.reason === 'duplicate') {
        throw new VaultError(
          'DUPLICATE_PAYLOAD',
          'Another device already uses this pairing code, so this one cannot be restored. Delete or edit that device first.',
          { existingDeviceId: result.existingDeviceId },
        );
      }
      throw new VaultError('NOT_FOUND', 'Device is not in Trash');
    });
  }

  restoreDevices(ids: string[]): Promise<RestoreResult> {
    return this.act(() => this.store.restoreMany(ids));
  }

  purgeDevice(id: string) {
    return this.act(() => {
      if (this.store.purge({ ids: [id] }).length === 0) throw new VaultError('NOT_FOUND', 'Device is not in Trash');
    });
  }

  emptyTrash() {
    return this.act(() => this.store.purge().length);
  }

  bulkUpdate(ids: string[], changes: BulkUpdateInput) {
    return this.act(() => this.store.bulkUpdate(ids, changes));
  }

  /** Photos aren't kept on the phone yet, so a merge copies none. */
  mergeDevices(targetId: string, sourceIds: string[]) {
    return this.act(() => this.store.mergeDevices(targetId, sourceIds));
  }

  createArea(name: string) {
    return this.act(() => this.store.createArea({ name }).id);
  }

  createCategory(name: string) {
    return this.act(() => this.store.createCategory({ name }).id);
  }

  renameListItem(kind: ListKind, id: string, name: string) {
    return this.act(() => {
      if (kind === 'areas') return { name: this.store.updateArea(id, { name }).name, merged: false };
      if (kind === 'categories') return { name: this.store.updateCategory(id, { name }).name, merged: false };
      const tag = this.store.renameTag(id, { name });
      return { name: tag.name, merged: tag.merged };
    });
  }

  deleteListItem(kind: ListKind, id: string) {
    return this.act(() => {
      if (kind === 'areas') this.store.deleteArea(id);
      else if (kind === 'categories') this.store.deleteCategory(id);
      else this.store.deleteTag(id);
    });
  }

  /** Restores a backup file into this phone's vault. Throws for a file that isn't an export. */
  importBundle(bundle: unknown, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }): Promise<ImportSummary> {
    return this.act(() => {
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
