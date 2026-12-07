import {
  lookupIdsFor,
  parsePairingInput,
  type BackupLogItem,
  type Device,
  type HomeAssistantSummaryResponse,
  type ImportSummary,
  type Protocol,
  type RestoreResponse,
  type TrashedDevice,
  type ZWaveJsServerSummaryResponse,
} from '@pairbasket/shared';

import type { BulkUpdateInput, Connection, CreateDeviceInput, ServerSettings, UpdateDeviceInput } from './api';
import type { LocalVault, ListKind } from './localVault';
import type { AddressCheck, ConnectPlan, ServerSession } from './serverSession';
import type { SyncController } from './syncController';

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

type Names = { vendorName: string | null; productName: string | null } | null;

export interface ActionDeps {
  local: LocalVault;
  session: ServerSession;
  sync: SyncController;
  /** Shows what's in the vault now. */
  refresh: () => void;
  /** Maker and model from the CSA's product list (lib/dcl.ts). */
  lookupNames: (vendorId: number, productId: number) => Promise<Names>;
  /** Whether new Matter devices get their maker and model from that list (an app preference). */
  phoneLookup: () => boolean;
  /** Downloads a file from the server with its headers and opens the share sheet. */
  downloadAndShare: (
    request: { url: string; headers: Record<string, string> },
    filename: string,
    mimeType: string
  ) => Promise<void>;
  shareText: (text: string, filename: string, mimeType: string) => Promise<void>;
  appVersion: string;
}

export type VaultActions = ReturnType<typeof createVaultActions>;

/**
 * Everything the screens can do with the vault and the server, as plain functions. A change
 * is saved on the phone, shown at once and synced shortly after; what only a server can do
 * (its backups and settings) throws NeedsServerError without one.
 */
export function createVaultActions(deps: ActionDeps) {
  const { local, session, sync, refresh } = deps;

  /** A change to the vault: shown at once, and synced shortly after. */
  const change = async <T>(work: (v: LocalVault) => Promise<T>): Promise<T> => {
    try {
      return await work(local);
    } finally {
      refresh();
      sync.schedule();
    }
  };

  return {
    // The server
    prepareConnect: (connection: Connection): Promise<ConnectPlan> => session.prepareConnect(connection, local),
    /** Connects the server from a plan, sends this phone's vault if it has one, and syncs. */
    async connect(plan: ConnectPlan): Promise<void> {
      await session.connect(plan, local);
      sync.reset({ keepLastSynced: true });
      refresh();
      await sync.run();
    },
    cancelConnect: (plan: ConnectPlan): Promise<void> => session.cancelConnect(plan),
    async disconnect(): Promise<void> {
      sync.cancel();
      await session.disconnect(local);
      sync.reset();
      refresh();
    },
    async setAddress(which: 'home' | 'away', url: string | null): Promise<AddressCheck> {
      const check = await session.setAddress(which, url);
      void sync.run();
      return check;
    },
    sync: (): Promise<void> => sync.run(),

    // Codes and devices
    async checkCode(payload: string, protocol?: Protocol): Promise<CheckedCode> {
      // Decoding happens on the phone, so a bad code is caught even offline. Throws PairingCodeError.
      const parsed = parsePairingInput(payload, protocol);
      const owner = local.store.findCodeOwner(parsed);
      const ids =
        parsed.protocol === 'matter' ? lookupIdsFor([{ payload: parsed.qrPayload ?? parsed.manualCode }]) : null;
      const names = ids && deps.phoneLookup() ? await deps.lookupNames(ids.vendorId, ids.productId) : null;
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
    async saveNewDevice(input: CreateDeviceInput): Promise<Device> {
      // Maker and model from the CSA's list when they weren't typed.
      const ids = lookupIdsFor(input.codes);
      const names =
        ids && deps.phoneLookup() && (!input.manufacturer?.trim() || !input.model?.trim())
          ? await deps.lookupNames(ids.vendorId, ids.productId)
          : null;
      return change((v) => v.createDevice(input, names));
    },
    updateDevice: (id: string, input: UpdateDeviceInput) => change((v) => v.updateDevice(id, input)),
    addCode: (id: string, payload: string, protocol?: Protocol) => change((v) => v.addCode(id, { payload, protocol })),
    async deleteDevice(id: string): Promise<void> {
      await change((v) => v.deleteDevices([id]));
    },
    /** Area, category, status or added tags for several devices. Resolves to how many changed. */
    bulkUpdate: (ids: string[], changes: BulkUpdateInput) => change((v) => v.bulkUpdate(ids, changes)),
    /** Moves several devices to Trash. Resolves to how many moved. */
    bulkDelete: (ids: string[]) => change((v) => v.deleteDevices(ids)),
    /** One device with every selected device's codes; the others go to Trash. */
    mergeDevices: (targetId: string, sourceIds: string[]) => change((v) => v.mergeDevices(targetId, sourceIds)),

    // Trash
    /** What's in Trash, and how many days a device stays there. */
    listTrash: (): Promise<{ items: TrashedDevice[]; retentionDays: number }> => local.listTrash(),
    /** Brings a device back. Throws ApiClientError DUPLICATE_PAYLOAD when a live device has its code. */
    restoreDevice: (id: string) => change((v) => v.restoreDevice(id)),
    /** Puts several devices back from Trash (Undo after a bulk delete). */
    restoreDevices: (ids: string[]): Promise<RestoreResponse> => change((v) => v.restoreDevices(ids)),
    purgeDevice: (id: string) => change((v) => v.purgeDevice(id)),
    emptyTrash: () => change((v) => v.emptyTrash()),

    // Areas, categories and tags
    createArea: (name: string) => change((v) => v.createArea(name)),
    createCategory: (name: string) => change((v) => v.createCategory(name)),
    /** Renames an area, category or tag. A tag renamed onto another's name merges into it. */
    renameListItem: (kind: ListKind, id: string, name: string) => change((v) => v.renameListItem(kind, id, name)),
    /** Deletes an area, category or tag; devices keep everything else. */
    deleteListItem: (kind: ListKind, id: string) => change((v) => v.deleteListItem(kind, id)),

    // Photos
    /** Sets a device's sticker photo from a taken or chosen image (a file uri). */
    async setStickerPhoto(deviceId: string, uri: string): Promise<void> {
      try {
        await local.photos.set(deviceId, uri, local.sync.recording);
      } finally {
        refresh();
        sync.schedule();
      }
    },
    async removeStickerPhoto(deviceId: string): Promise<void> {
      local.photos.remove(deviceId, local.sync.recording);
      refresh();
      sync.schedule();
    },

    // Backups and files
    /** The server's settings, for its backup schedule (Settings › Backups). Needs the server. */
    getServerSettings: async (): Promise<ServerSettings> => (await session.api()).getSettings(),
    /** Linking to Home Assistant in numbers, for the Devices strip. Needs the server. */
    getHomeAssistantSummary: async (): Promise<HomeAssistantSummaryResponse> =>
      (await session.api()).getHomeAssistantSummary(),
    /** New Z-Wave JS UI SmartStart entries in numbers, for the Devices strip. Needs the server. */
    getZWaveJsServerSummary: async (): Promise<ZWaveJsServerSummaryResponse> =>
      (await session.api()).getZWaveJsServerSummary(),
    /** Settings › Backups: the server's backup log, and a backup made now. Need the server. */
    listBackups: async (): Promise<BackupLogItem[]> => (await session.api()).listBackups(),
    backUpNow: async (): Promise<BackupLogItem> => (await session.api()).runBackupNow(),
    /** Restores a backup file: into the phone's vault, or with a server, on the server. */
    async restoreBackup(
      bundle: unknown,
      opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }
    ): Promise<ImportSummary> {
      if (!session.connection) {
        if (opts.dryRun) return local.importBundle(bundle, opts);
        return change((v) => v.importBundle(bundle, opts));
      }
      // With a server, the server restores (its rules, its photos) and the phone pulls it all.
      const summary = await (await session.api()).importBundle(bundle, opts);
      if (!opts.dryRun) await sync.run({ full: true });
      return summary;
    },
    /** Downloads a file from the server (a backup or an export) and opens the share sheet. */
    async shareServerFile(path: string, filename: string, mimeType: string): Promise<void> {
      const api = await session.api();
      await deps.downloadAndShare(api.authorized(path), filename, mimeType);
    },
    /** Saves a copy of the phone's vault (backup .json or spreadsheet .csv) through the share sheet. */
    async sharePhoneCopy(format: 'json' | 'csv'): Promise<void> {
      const file = local.exportFile(format, deps.appVersion);
      await deps.shareText(file.text, file.filename, file.mimeType);
    },
  };
}
