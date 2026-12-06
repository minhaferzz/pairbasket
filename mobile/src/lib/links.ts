/**
 * Whether the server keeps a device's links to other systems (its Home Assistant device, ids
 * from imports): a server whose meta names `externalIds`. An older one ignores the links a
 * phone sends, so they stay on the phone until the server is updated, and are sent then (see
 * SyncController). Null when it's not known yet, or there's no server.
 */
export function serverKeepsLinks(mode: 'local' | 'server', serverFeatures: readonly string[] | null): boolean | null {
  if (mode === 'local' || serverFeatures === null) return null;
  return serverFeatures.includes('externalIds');
}

/** Said under a device's links while the server can't keep them. */
export const SERVER_BEHIND_NOTE =
  'PairBasket on your server is older, so links changed here stay on this phone. They’ll reach the server once you update it.';
