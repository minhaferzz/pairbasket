import { HOME_ASSISTANT_SOURCE, type Device } from '@pairbasket/shared';
import { useEffect, useState } from 'react';

/**
 * A link that opens one device's codes, such as from a Home Assistant dashboard:
 * `#device/<PairBasket's id>`, or `#device/<source>/<id>` for its id in another system
 * (`#device/homeassistant/<Home Assistant device id>`).
 */
export type DeviceLink = { id: string } | { source: string; externalId: string };

const PREFIX = '#device/';

export function parseDeviceHash(hash: string): DeviceLink | null {
  if (!hash.startsWith(PREFIX)) return null;
  const parts = hash.slice(PREFIX.length).split('/');
  try {
    const [first = '', second, ...rest] = parts.map(decodeURIComponent);
    if (rest.length || !first) return null;
    if (second === undefined) return { id: first };
    return second ? { source: first.toLowerCase(), externalId: second } : null;
  } catch {
    // A malformed escape (%zz).
    return null;
  }
}

export function deviceHash(link: DeviceLink): string {
  return 'id' in link
    ? `${PREFIX}${encodeURIComponent(link.id)}`
    : `${PREFIX}${encodeURIComponent(link.source)}/${encodeURIComponent(link.externalId)}`;
}

export function findLinkedDevice(devices: readonly Device[], link: DeviceLink): Device | undefined {
  return 'id' in link
    ? devices.find((d) => d.id === link.id)
    : devices.find((d) => d.externalSource === link.source && d.externalId === link.externalId);
}

/** Said when a link's device isn't in PairBasket, or is in Trash. */
export function missingDeviceMessage(link: DeviceLink): string {
  if ('id' in link) return 'That device isn’t in PairBasket anymore.';
  return link.source === HOME_ASSISTANT_SOURCE
    ? 'No device in PairBasket is linked to that Home Assistant device.'
    : `No device in PairBasket has that id from ${link.source || 'an import'}.`;
}

/**
 * The device link in the address, when the page opens with one or one is followed while it's
 * open. The address is tidied straight away, so Back doesn't open it again; `done` clears it.
 */
export function useDeviceLink(): [DeviceLink | null, () => void] {
  const [link, setLink] = useState<DeviceLink | null>(() => parseDeviceHash(window.location.hash));
  useEffect(() => {
    const read = () => {
      const found = parseDeviceHash(window.location.hash);
      if (!found) return;
      setLink(found);
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  return [link, () => setLink(null)];
}
