import type {
  Device,
  ExportBundle,
  HomeAssistantConnection,
  HomeAssistantStatus,
  ScriptDevice,
  ZWaveJsServerStatus,
} from '@pairbasket/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './api.js';
import { resizeImageForUpload } from './qrScanner.js';
import { keys, lists, type Change } from './queries.js';

/**
 * Every change the web app makes to the vault, each saying which lists it touches. The query
 * client reads those lists again once the save is done (see `createQueryClient`), so a save
 * can't forget to. `mutateAsync` resolves after they're read; `isPending` covers both.
 */
const useSave = <V, R>(touches: Change, save: (variables: V) => Promise<R>) =>
  // Only the variables: useMutation passes a second argument, which an API call would take
  // for its optional one.
  useMutation({ mutationFn: (variables: V) => save(variables), meta: { touches } });

/** A sticker photo, made small enough to upload. */
const uploadSticker = async (deviceId: string, photo: Blob) =>
  api.uploadDeviceImage(deviceId, 'sticker', await resizeImageForUpload(photo), 'sticker.jpg');

type NewDevice = Parameters<typeof api.createDevice>[0];
/** A new device, saved without its sticker photo when that failed to upload. */
export type SavedDevice = Device & { stickerFailed?: true };
type DeviceChanges = Parameters<typeof api.updateDevice>[1];

// Devices
/**
 * Saves a new device, then its sticker photo. The device is saved even when the photo then
 * fails (`stickerFailed`): saving again would only find its codes already saved.
 */
export const useCreateDevice = () =>
  useSave('devices', async ({ sticker, ...device }: NewDevice & { sticker?: Blob | null }): Promise<SavedDevice> => {
    const created = await api.createDevice(device);
    if (!sticker) return created;
    try {
      await uploadSticker(created.id, sticker);
      return created;
    } catch {
      return { ...created, stickerFailed: true };
    }
  });
export const useUpdateDevice = () =>
  useSave(
    'devices',
    async ({ id, changes, sticker }: { id: string; changes: DeviceChanges; sticker?: Blob | null }) => {
      await api.updateDevice(id, changes);
      if (sticker) await uploadSticker(id, sticker);
    }
  );
/**
 * Fills devices' blanks from their Home Assistant devices (see `homeAssistantFill`): each device's
 * changes, one after another, and the device list read once at the end. Answers with how many
 * were saved; when one fails, the ones before it stay saved and the error says how many.
 */
export const useFillFromHomeAssistant = (partialVerb = 'Filled in') =>
  useSave('devices', async (fills: { id: string; changes: DeviceChanges }[]) => {
    let saved = 0;
    for (const { id, changes } of fills) {
      try {
        await api.updateDevice(id, changes);
      } catch (err) {
        if (!saved) throw err;
        const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
        throw new Error(`${partialVerb} ${saved} of ${fills.length} devices, then one couldn’t be saved.${reason}`);
      }
      saved++;
    }
    return saved;
  });
export const useBulkUpdateDevices = () => useSave('devices', api.bulkUpdateDevices);

// Into and out of Trash
export const useDeleteDevice = () => useSave('trash', api.deleteDevice);
export const useBulkDeleteDevices = () => useSave('trash', api.bulkDeleteDevices);
export const useRestoreDevices = () => useSave('trash', api.restoreDevices);
/** The others go to Trash, as a backup. */
export const useMergeDevices = () =>
  useSave('trash', ({ keepId, otherIds }: { keepId: string; otherIds: string[] }) =>
    api.mergeDevices(keepId, otherIds)
  );
export const usePurgeTrashed = () => useSave('trash', api.purgeTrashedDevice);
export const useEmptyTrash = () => useSave('trash', () => api.emptyTrash());

// Areas and categories
/** The calls behind Settings › Areas and › Categories, which shows only names. */
interface NamedListCalls {
  create: (data: { name: string }) => Promise<unknown>;
  update: (id: string, data: { name: string }) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
}
const NAMED: Record<'areas' | 'categories', NamedListCalls & { deleted: Change }> = {
  areas: { create: api.createArea, update: api.updateArea, remove: api.deleteArea, deleted: 'areaDeleted' },
  categories: {
    create: api.createCategory,
    update: api.updateCategory,
    remove: api.deleteCategory,
    deleted: 'categoryDeleted',
  },
};
/** Adding, renaming and deleting areas, or categories: Settings › Areas and › Categories. */
export function useNamedListSaves(kind: keyof typeof NAMED) {
  const calls = NAMED[kind];
  return {
    create: useSave(kind, (name: string) => calls.create({ name })),
    rename: useSave(kind, ({ id, name }: { id: string; name: string }) => calls.update(id, { name })),
    remove: useSave(calls.deleted, calls.remove),
  };
}
/** An area or category made from a device's form, which then selects it. */
export const useCreateArea = () => useSave('areas', (name: string) => api.createArea({ name }));
export const useCreateCategory = () => useSave('categories', (name: string) => api.createCategory({ name }));

// Tags
export const useRenameTag = () =>
  useSave('tags', ({ id, name }: { id: string; name: string }) => api.renameTag(id, name));
export const useDeleteTag = () => useSave('tags', api.deleteTag);

// Backups
export const useBackUpNow = () => useSave('backups', () => api.runBackupNow());
/** A restore can change anything in the vault, and makes a backup first. */
export const useRestoreBackup = () =>
  useSave('vault', ({ bundle, strategy }: { bundle: ExportBundle; strategy: 'skip' | 'overwrite' }) =>
    api.importBundle(bundle, { dryRun: false, strategy })
  );

export const useImportZWaveJsUi = () =>
  useSave('vault', (entries: Parameters<typeof api.importZWaveJsUi>[0]) =>
    api.importZWaveJsUi(entries, { dryRun: false })
  );

export const useImportDevices = () =>
  useSave(
    'vault',
    ({ devices, strategy, source }: { devices: ScriptDevice[]; strategy: 'skip' | 'overwrite'; source: string }) =>
      api.importDevices(devices, { dryRun: false, strategy, source })
  );

// The server's settings and its phones: the answer is the new state, so it goes straight into
// the cache instead of being read again.
/**
 * Settings › Integrations › Matter device lookup's switch, and making or rotating the API key. A new key is in the
 * answer this once, for the page to show; it's kept out of the cache.
 */
export function useUpdateSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (changes: Parameters<typeof api.updateSettings>[0]) => api.updateSettings(changes),
    onSuccess: ({ apiKey: _shownOnce, ...settings }) => client.setQueryData(lists.settings.queryKey, settings),
  });
}
/** Saving or removing the connection to Home Assistant: the settings show it, and its devices are read afresh. */
export function useHomeAssistantConnection() {
  const client = useQueryClient();
  const onSuccess = (homeAssistant: HomeAssistantStatus) => {
    client.setQueryData(lists.settings.queryKey, (settings) => settings && { ...settings, homeAssistant });
    client.removeQueries({ queryKey: keys.homeAssistantDevices });
  };
  return {
    save: useMutation({ mutationFn: (c: HomeAssistantConnection) => api.saveHomeAssistant(c), onSuccess }),
    remove: useMutation({ mutationFn: () => api.removeHomeAssistant(), onSuccess }),
  };
}
/** Saving or forgetting the Z-Wave JS server's address: the settings show it. */
export function useZWaveJsServerConnection() {
  const client = useQueryClient();
  const onSuccess = (zwaveJsServer: ZWaveJsServerStatus) => {
    client.setQueryData(lists.settings.queryKey, (settings) => settings && { ...settings, zwaveJsServer });
    client.removeQueries({ queryKey: keys.zwaveJsServerSummary });
  };
  return {
    save: useMutation({ mutationFn: (url: string) => api.saveZWaveJsServer(url), onSuccess }),
    remove: useMutation({ mutationFn: () => api.clearZWaveJsServer(), onSuccess }),
  };
}
/** Ignore, Stop ignoring: the list comes back with the connection, and goes into the settings. */
export function useIgnoreHomeAssistant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: Parameters<typeof api.ignoreHomeAssistantDevices>[0]) =>
      api.ignoreHomeAssistantDevices(change),
    onSuccess: (homeAssistant) =>
      client.setQueryData(lists.settings.queryKey, (settings) => settings && { ...settings, homeAssistant }),
  });
}
export const useLinkHomeAssistant = () =>
  useSave('devices', (links: Parameters<typeof api.linkHomeAssistantDevices>[0]) =>
    api.linkHomeAssistantDevices(links)
  );

export function useRenamePhone() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.renamePhoneKey(id, name),
    onSuccess: (renamed) =>
      client.setQueryData(lists.phoneKeys.queryKey, (phones) =>
        phones?.map((p) => (p.id === renamed.id ? renamed : p))
      ),
  });
}
export function useDisconnectPhone() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.revokePhoneKey(id),
    onSuccess: (_answer, id) =>
      client.setQueryData(lists.phoneKeys.queryKey, (phones) => phones?.filter((p) => p.id !== id)),
  });
}
