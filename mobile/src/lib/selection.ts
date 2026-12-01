/**
 * Bulk Edit and Merge are their own screens, opened from the device list while devices are
 * selected. When one of them finishes, the list should stop selecting, as the web app does;
 * a cancelled Edit or Merge keeps the selection. This is how those screens tell the list.
 */
const listeners = new Set<() => void>();

/** Called by a bulk screen once its change is saved. */
export function endSelection(): void {
  for (const listener of listeners) listener();
}

/** The device list listens while it's mounted. Returns the unsubscribe. */
export function onSelectionEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Route params carry the selection as one comma-separated string, as Flip through does. */
export const idsParam = (ids: string[]) => ids.join(',');
export const idsFromParam = (param: string | string[] | undefined): string[] =>
  (Array.isArray(param) ? param.join(',') : (param ?? '')).split(',').filter(Boolean);
