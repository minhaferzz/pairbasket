import { MutationCache, QueryClient, useQuery, type QueryClient as Client } from '@tanstack/react-query';
import type { Area, Category, Device, Tag } from '@pairbasket/shared';
import { useMemo } from 'react';
import type { TagSuggestion } from '../components/TagInput.js';
import { api } from './api.js';

/**
 * What the web app reads from the server, each list its own cached query. A component asks for
 * the lists it shows; a save says which lists it touches (`meta.touches`, see `mutations.ts`),
 * and only those are read again once it's done. Lists are also read again when the tab comes back into focus, so a change
 * made on a phone shows up without reloading the page.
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

export const useMeta = () => useQuery({ queryKey: keys.meta, queryFn: api.getMeta });
export const useDevices = () => useQuery({ queryKey: keys.devices, queryFn: () => api.listDevices() });
export const useAreas = () => useQuery({ queryKey: keys.areas, queryFn: api.listAreas });
export const useCategories = () => useQuery({ queryKey: keys.categories, queryFn: api.listCategories });
export const useTags = () => useQuery({ queryKey: keys.tags, queryFn: api.listTags });
export const useTrash = () => useQuery({ queryKey: keys.trash, queryFn: api.listTrash });
export const useServerSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.getSettings });
export const useBackups = () => useQuery({ queryKey: keys.backups, queryFn: api.listBackups });
/**
 * A server from before phone keys has no list: the query fails, and Phones shows none.
 * `pollEvery` reads it again on a timer (in ms), while waiting for a phone to connect.
 */
export const usePhoneKeys = ({ pollEvery = false }: { pollEvery?: number | false } = {}) =>
  useQuery({ queryKey: keys.phoneKeys, queryFn: api.listPhoneKeys, refetchInterval: pollEvery });

/** The same empty list each time, so a memo over a list still loading holds. */
const NONE: never[] = [];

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
 */
export const touches = {
  devices: [keys.devices, keys.meta, keys.tags],
  trash: [keys.devices, keys.meta, keys.tags, keys.trash],
  areas: [keys.areas, keys.devices, keys.meta],
  categories: [keys.categories, keys.devices, keys.meta],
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
