import type { ExportBundle, PhoneKey } from '@pairbasket/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './api.js';
import { resizeImageForUpload } from './qrScanner.js';
import { keys, type Change } from './queries.js';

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
type DeviceChanges = Parameters<typeof api.updateDevice>[1];

// Devices
export const useCreateDevice = () =>
  useSave('devices', async ({ sticker, ...device }: NewDevice & { sticker?: Blob | null }) => {
    const created = await api.createDevice(device);
    if (sticker) await uploadSticker(created.id, sticker);
    return created;
  });
export const useUpdateDevice = () =>
  useSave('devices', async ({ id, changes, sticker }: { id: string; changes: DeviceChanges; sticker?: Blob | null }) => {
    await api.updateDevice(id, changes);
    if (sticker) await uploadSticker(id, sticker);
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
const NAMED: Record<'areas' | 'categories', NamedListCalls> = {
  areas: { create: api.createArea, update: api.updateArea, remove: api.deleteArea },
  categories: { create: api.createCategory, update: api.updateCategory, remove: api.deleteCategory },
};
/** Adding, renaming and deleting areas, or categories: Settings › Areas and › Categories. */
export function useNamedListSaves(kind: keyof typeof NAMED) {
  const calls = NAMED[kind];
  return {
    create: useSave(kind, (name: string) => calls.create({ name })),
    rename: useSave(kind, ({ id, name }: { id: string; name: string }) => calls.update(id, { name })),
    remove: useSave(kind, calls.remove),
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

// The server's settings and its phones: the answer is the new state, so it goes straight into
// the cache instead of being read again.
/** Settings › General's lookup switch, and making or rotating the API key (the answer shows it, once). */
export function useUpdateSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (changes: Parameters<typeof api.updateSettings>[0]) => api.updateSettings(changes),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}
export function useDisconnectPhone() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.revokePhoneKey(id),
    onSuccess: (_answer, id) =>
      client.setQueryData<PhoneKey[]>(keys.phoneKeys, (phones) => phones?.filter((p) => p.id !== id)),
  });
}
