import { QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, type RenderOptions } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createQueryClient } from '../src/lib/queries.js';

/** The lists refreshed by the last render's changes, by name: `['devices', 'meta', 'trash']`. */
let refreshedLists: string[] = [];
export const refreshed = () => [...new Set(refreshedLists)].sort();

/**
 * Testing Library's render, with a query cache for components that read or refresh the app's
 * lists, recording which lists their changes refresh (see `refreshed`).
 */
export function render(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  const client = createQueryClient();
  refreshedLists = [];
  const invalidate = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters, opts) => {
    const key = filters?.queryKey?.[0];
    if (typeof key === 'string') refreshedLists.push(key);
    return invalidate(filters, opts);
  }) as typeof client.invalidateQueries;
  return rtlRender(ui, {
    ...options,
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}
