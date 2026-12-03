import { QueryClient, useQuery, useQueryClient, type QueryClient as Client } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from './api.js';

/**
 * What the web app reads from the server, each list its own cached query. A component asks for
 * the lists it shows; a change says which lists it touched (`refresh` below), and only those
 * are read again. Lists are also read again when the tab comes back into focus, so a change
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
  return new QueryClient({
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
}

export const useMeta = () => useQuery({ queryKey: keys.meta, queryFn: api.getMeta });
export const useDevices = () => useQuery({ queryKey: keys.devices, queryFn: () => api.listDevices() });
export const useAreas = () => useQuery({ queryKey: keys.areas, queryFn: api.listAreas });
export const useCategories = () => useQuery({ queryKey: keys.categories, queryFn: api.listCategories });
export const useTags = () => useQuery({ queryKey: keys.tags, queryFn: api.listTags });
export const useTrash = () => useQuery({ queryKey: keys.trash, queryFn: api.listTrash });
export const useServerSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.getSettings });
export const useBackups = () => useQuery({ queryKey: keys.backups, queryFn: api.listBackups });
/** A server from before phone keys has no list: the query fails, and Phones shows none. */
export const usePhoneKeys = () => useQuery({ queryKey: keys.phoneKeys, queryFn: api.listPhoneKeys });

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
  /** A restore can change anything in the vault, and makes a backup. */
  vault: [keys.devices, keys.meta, keys.areas, keys.categories, keys.tags, keys.trash, keys.backups],
} as const;

/** Reads again the lists a kind of change touched. */
export function refresh(client: Client, what: Change): Promise<void> {
  return Promise.all(touches[what].map((queryKey) => client.invalidateQueries({ queryKey }))).then(() => undefined);
}

/** What a kind of change refreshes: the key of `touches`. */
export type Change = keyof typeof touches;

/**
 * For a component that changes the vault: `refresh('trash')` after deleting a device reads
 * again the lists that changed (devices, Trash, the counts), and nothing else.
 */
export function useRefresh(): (what: Change) => Promise<void> {
  const client = useQueryClient();
  return useCallback((what: Change) => refresh(client, what), [client]);
}
