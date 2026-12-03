import { QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, type RenderOptions } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createQueryClient, keys } from '../src/lib/queries.js';

/** The lists refreshed by the last render's changes, by name: `['devices', 'meta', 'trash']`. */
let refreshedLists: string[] = [];
export const refreshed = () => [...new Set(refreshedLists)].sort();

/** Lists already in the cache, as if just read from the server: `{ areas: [...] }`. */
export type Lists = Partial<Record<keyof typeof keys, unknown>>;

/**
 * Testing Library's render, with a query cache for components that read or refresh the app's
 * lists, recording which lists their changes refresh (see `refreshed`). `lists` puts lists in
 * the cache first, so a component reads them without asking the server.
 */
export function render(
  ui: ReactElement,
  { lists = {}, ...options }: Omit<RenderOptions, 'wrapper'> & { lists?: Lists } = {}
) {
  const client = createQueryClient();
  for (const [name, data] of Object.entries(lists)) client.setQueryData(keys[name as keyof typeof keys], data);
  refreshedLists = [];
  const invalidate = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters, opts) => {
    const key = filters?.queryKey?.[0];
    if (typeof key === 'string') refreshedLists.push(key);
    return invalidate(filters, opts);
  }) as typeof client.invalidateQueries;
  const result = rtlRender(ui, {
    ...options,
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  // The cache too, for a test that checks what was (or wasn't) kept in it.
  return { ...result, client };
}
