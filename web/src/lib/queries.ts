import type { Area, Category, Device, ExportBundle, ScriptDevice, Tag, ZWaveJsUiEntry } from '@pairbasket/shared';
import {
  MutationCache,
  QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient as Client,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import type { TagSuggestion } from '../components/TagInput.js';
import { api } from './api.js';

/**
 * What the web app reads from the server, each list its own cached query. A component asks for
 * the lists it shows; a save says which lists it touches (`meta.touches`, see `mutations.ts`),
 * and only those are read again once it's done. Lists are also read again when the tab comes
 * back into focus, so a change made on a phone shows up without reloading the page.
 */

/** One key per list, so a change can refresh exactly the lists it touched. */
export const keys = {
  meta: ['meta'],
  devices: ['devices'],
  areas: ['areas'],
  categories: ['categories'],
  tags: ['tags'],
  trash: ['trash'],
  settings: ['settings'],
  backups: ['backups'],
  phoneKeys: ['phoneKeys'],
  homeAssistantDevices: ['homeAssistantDevices'],
  zwaveJsServerSummary: ['zwaveJsServerSummary'],
} as const;

export function createQueryClient(): Client {
  const client: Client = new QueryClient({
    // Every save (a `useMutation` with `meta.touches`) reads again what it touched once it's
    // done, and is done only when they're read. Failed saves too: one that was two requests
    // (a device, then its photo) may have changed the vault before it failed.
    mutationCache: new MutationCache({
      onSettled: (_data, _error, _variables, _context, mutation) => {
        const what = mutation.meta?.touches;
        return what ? refresh(client, what) : undefined;
      },
    }),
    defaultOptions: {
      queries: {
        // A list read in the last few seconds is used as it is (opening Settings doesn't read
        // everything again); older ones are read again on focus, as above.
        staleTime: 10_000,
        // A failed read is shown, not retried quietly: the server is on the home network, and
        // a signed-out (401) answer has to show the unlock screen at once.
        retry: false,
      },
    },
  });
  return client;
}

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: { touches?: Change };
  }
}

/**
 * How each list is read: its key, and the read, which passes on the query's AbortSignal so a
 * read nobody waits for any more is cancelled. `setQueryData(lists.settings.queryKey, …)` is
 * typed by it.
 */
export const lists = {
  meta: queryOptions({ queryKey: keys.meta, queryFn: ({ signal }) => api.getMeta(signal) }),
  devices: queryOptions({ queryKey: keys.devices, queryFn: ({ signal }) => api.listDevices(undefined, signal) }),
  areas: queryOptions({ queryKey: keys.areas, queryFn: ({ signal }) => api.listAreas(signal) }),
  categories: queryOptions({ queryKey: keys.categories, queryFn: ({ signal }) => api.listCategories(signal) }),
  tags: queryOptions({ queryKey: keys.tags, queryFn: ({ signal }) => api.listTags(signal) }),
  trash: queryOptions({ queryKey: keys.trash, queryFn: ({ signal }) => api.listTrash(signal) }),
  settings: queryOptions({ queryKey: keys.settings, queryFn: ({ signal }) => api.getSettings(signal) }),
  backups: queryOptions({ queryKey: keys.backups, queryFn: ({ signal }) => api.listBackups(signal) }),
  phoneKeys: queryOptions({ queryKey: keys.phoneKeys, queryFn: ({ signal }) => api.listPhoneKeys(signal) }),
};

/** `enabled: false` reads nothing: App's lists while the vault is locked. */
type Live = { enabled?: boolean };

export const useMeta = ({ enabled = true }: Live = {}) => useQuery({ ...lists.meta, enabled });
export const useDevices = ({ enabled = true }: Live = {}) => useQuery({ ...lists.devices, enabled });
export const useAreas = ({ enabled = true }: Live = {}) => useQuery({ ...lists.areas, enabled });
export const useCategories = ({ enabled = true }: Live = {}) => useQuery({ ...lists.categories, enabled });
export const useTags = ({ enabled = true }: Live = {}) => useQuery({ ...lists.tags, enabled });
export const useTrash = () => useQuery(lists.trash);
export const useServerSettings = ({ enabled = true }: Live = {}) => useQuery({ ...lists.settings, enabled });
export const useBackups = () => useQuery(lists.backups);
/**
 * The Home Assistant devices set aside on the matching screen (Ignore), kept on the server with
 * the settings: left out of suggestions and counts, and last in the picker.
 */
export function useHomeAssistantIgnored(): ReadonlySet<string> {
  const ids = useQuery({ ...lists.settings, select: (s) => s.homeAssistant?.ignored }).data;
  return useMemo(() => new Set(ids ?? NONE), [ids]);
}
/**
 * Home Assistant's devices, read from the server's cache when asked (`enabled`): the dashboard
 * status strip, matching screen, or device links. Asked again after a minute: a cheap read, as the
 * server reads Home Assistant itself at most every 5 minutes (or when forced).
 */
export const useHomeAssistantDevices = ({ enabled = true }: Live = {}) =>
  useQuery({
    queryKey: keys.homeAssistantDevices,
    queryFn: ({ signal }) => api.listHomeAssistantDevices(signal),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
/** Forces a live fetch from Home Assistant (`?refresh=1`) and updates the shared query cache. */
export function useRefreshHomeAssistantDevices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.listHomeAssistantDevices(undefined, { refresh: true }),
    onSuccess: (data) => queryClient.setQueryData(keys.homeAssistantDevices, data),
  });
}
/**
 * How many entries on the Z-Wave JS server's SmartStart list are new, for the dashboard strip
 * (`enabled` once an address is saved). Keyed by when the vault last changed, so an import, a
 * delete or a restore counts again; otherwise asked again after a minute, a cheap read, as the
 * server reads the list itself at most every 5 minutes.
 */
export function useZWaveJsServerSummary({ enabled = true }: Live = {}) {
  const meta = useQuery({ ...lists.meta, enabled }).data;
  return useQuery({
    queryKey: [...keys.zwaveJsServerSummary, meta?.lastModified ?? null, meta?.trashCount ?? null],
    queryFn: ({ signal }) => api.getZWaveJsServerSummary(signal),
    enabled,
    staleTime: 60_000,
    placeholderData: (previous) => previous,
  });
}
/** Reads Home Assistant's devices from the query cache without starting a network request. */
export const useCachedHomeAssistantDevices = () =>
  useQuery({
    queryKey: keys.homeAssistantDevices,
    queryFn: ({ signal }) => api.listHomeAssistantDevices(signal),
    enabled: false,
  }).data;
/**
 * A server from before phone keys has no list: the query fails, and Phones shows none.
 * `pollEvery` reads it again on a timer (in ms), while waiting for a phone to connect.
 */
export const usePhoneKeys = ({ pollEvery = false }: { pollEvery?: number | false } = {}) =>
  useQuery({ ...lists.phoneKeys, refetchInterval: pollEvery });

/**
 * What restoring a backup file would do (a dry run, which changes nothing), for one file and
 * one choice of skip or overwrite. Switching back and forth shows each answer for its own
 * choice, never one that arrived late for the other; each is asked for once. `fileId` tells
 * one chosen file from the next.
 */
export const useRestorePreview = (file: { id: number; bundle: ExportBundle } | null, strategy: 'skip' | 'overwrite') =>
  useQuery({
    queryKey: ['restorePreview', file?.id ?? null, strategy],
    queryFn: ({ signal }) => api.importBundle(file!.bundle, { dryRun: true, strategy }, signal),
    enabled: file !== null,
    staleTime: Infinity,
    // While the other choice is being checked, the answer for this file stays on show (marked
    // as a placeholder), so the page doesn't jump; another file's answer never does.
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === file?.id ? previous : undefined),
  });

/**
 * What importing a list of devices would do, device by device, for the choice made about devices
 * already saved. While the other choice is checked, this file's answer stays on show as a placeholder.
 */
export const useDeviceListPreview = (
  file: { id: number; devices: ScriptDevice[] } | null,
  strategy: 'skip' | 'overwrite',
  source: string
) =>
  useQuery({
    queryKey: ['deviceListPreview', file?.id ?? null, strategy, source],
    queryFn: ({ signal }) => api.importDevices(file!.devices, { dryRun: true, strategy, source }, signal),
    enabled: file !== null,
    staleTime: Infinity,
    retry: false,
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === file?.id ? previous : undefined),
  });

/** What importing a Z-Wave JS UI file would do, entry by entry; checked once per file chosen. */
export const useZWaveJsUiPreview = (file: { id: number; entries: ZWaveJsUiEntry[] } | null) =>
  useQuery({
    queryKey: ['zwaveJsUiPreview', file?.id ?? null],
    queryFn: ({ signal }) => api.importZWaveJsUi(file!.entries, { dryRun: true }, signal),
    enabled: file !== null,
    staleTime: Infinity,
    retry: false,
  });

/** The same empty list each time, so a memo over a list still loading holds. */
export const NONE: never[] = [];

/**
 * The lists themselves, for a component that only shows them: empty while they load or if
 * they fail (App shows the load error and the unlock screen).
 */
export const useDeviceList = (): Device[] => useDevices().data ?? NONE;
export const useAreaList = (): Area[] => useAreas().data ?? NONE;
export const useCategoryList = (): Category[] => useCategories().data ?? NONE;
export const useTagList = (): Tag[] => useTags().data ?? NONE;

/** The vault's tags with how many devices have each, suggested while typing a device's tags. */
export function useTagSuggestions(): TagSuggestion[] {
  const tags = useTagList();
  const devices = useDeviceList();
  return useMemo(
    () =>
      tags.map((t) => ({ name: t.name, count: devices.filter((d) => d.tags.some((x) => x.name === t.name)).length })),
    [tags, devices]
  );
}

/**
 * What a kind of change touches, so a save reads again only those lists. A device change
 * moves the counts in meta and can add tags; deleting or restoring one moves Trash too.
 * Devices hold an area's or category's id, not its name: adding or renaming one changes only
 * its list, while deleting one changes the devices in it (and the unsorted count).
 */
export const touches = {
  devices: [keys.devices, keys.meta, keys.tags],
  trash: [keys.devices, keys.meta, keys.tags, keys.trash],
  areas: [keys.areas],
  areaDeleted: [keys.areas, keys.devices, keys.meta],
  categories: [keys.categories],
  categoryDeleted: [keys.categories, keys.devices, keys.meta],
  tags: [keys.tags, keys.devices, keys.meta],
  backups: [keys.backups],
  /** A restore can change anything in the vault, and makes a backup. */
  vault: [keys.devices, keys.meta, keys.areas, keys.categories, keys.tags, keys.trash, keys.backups],
} as const;

/** Reads again the lists a kind of change touched. */
function refresh(client: Client, what: Change): Promise<void> {
  return Promise.all(touches[what].map((queryKey) => client.invalidateQueries({ queryKey }))).then(() => undefined);
}

/** What a kind of change refreshes: the key of `touches`. */
export type Change = keyof typeof touches;
