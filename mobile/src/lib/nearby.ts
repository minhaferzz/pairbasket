import {
  MATTER_BLE_SERVICE_UUID,
  bytesFromBase64,
  matchMatterAdvertisement,
  parseMatterAdvertisement,
  type Device,
  type MatterAdvertisement,
  type MatterNearbyMatch,
} from '@pairbasket/shared';

/**
 * Find this device: what the phone hears from Matter devices in pairing mode, kept per
 * Bluetooth device and matched to the saved codes. Plain functions, so the screen only scans
 * and shows (see `useNearbyMatter`).
 */

/** One Matter device in pairing mode, as last heard. */
export interface Sighting {
  /** The phone's id for the Bluetooth device: its address on Android, a UUID on iOS. */
  id: string;
  advertisement: MatterAdvertisement;
  /** Signal strength in dBm: nearer is higher (less negative). */
  rssi: number;
  /** What it calls itself, if anything ("GRILLPLATS Plug0x0781"). */
  localName: string | null;
  lastSeen: number;
}

/** A device not heard from for this long has left pairing mode, or gone out of range. */
export const SIGHTING_TTL_MS = 15_000;

/**
 * The Matter advertisement in a scanned device's service data, or null. Libraries key service
 * data by the full 128-bit UUID, in either case; the 16-bit form is matched too.
 */
export function advertisementIn(
  serviceData: Readonly<Record<string, string>> | null | undefined
): MatterAdvertisement | null {
  if (!serviceData) return null;
  for (const [uuid, base64] of Object.entries(serviceData)) {
    const u = uuid.toLowerCase();
    if (u === MATTER_BLE_SERVICE_UUID || u.startsWith(`0000${MATTER_BLE_SERVICE_UUID}-`)) {
      return parseMatterAdvertisement(bytesFromBase64(base64));
    }
  }
  return null;
}

/** Adds or refreshes a sighting, and drops the ones not heard from lately. */
export function addSighting(list: readonly Sighting[], sighting: Sighting): Sighting[] {
  return [...list.filter((s) => s.id !== sighting.id && sighting.lastSeen - s.lastSeen < SIGHTING_TTL_MS), sighting];
}

/** Drops sightings not heard from lately. Answers the same list when nothing changed. */
export function pruneSightings(list: readonly Sighting[], now: number): readonly Sighting[] {
  const kept = list.filter((s) => now - s.lastSeen < SIGHTING_TTL_MS);
  return kept.length === list.length ? list : kept;
}

/** How close a device seems, from its signal. Rough: walls and bodies change it a lot. */
export type Nearness = 'close' | 'near' | 'far';
export const nearness = (rssi: number): Nearness => (rssi >= -60 ? 'close' : rssi >= -78 ? 'near' : 'far');

export interface NearbyRow {
  sighting: Sighting;
  /** Sure ones first; empty when no saved code fits. */
  matches: MatterNearbyMatch[];
}

/**
 * What a row can say about the device heard:
 * - `found`: exactly one saved code fits it fully.
 * - `same`: several saved codes fit it fully, as with devices that all advertise the same
 *   discriminator; only trying them tells which.
 * - `typed`: codes saved by typing the 11-digit code fit, which only narrows it down.
 * - `none`: no saved code fits.
 */
export type NearbyVerdict =
  | { kind: 'found'; match: MatterNearbyMatch }
  | { kind: 'same' | 'typed'; matches: MatterNearbyMatch[] }
  | { kind: 'none' };

export function nearbyVerdict(matches: readonly MatterNearbyMatch[]): NearbyVerdict {
  const exact = matches.filter((m) => m.kind === 'exact');
  if (exact.length === 1) return { kind: 'found', match: exact[0]! };
  if (exact.length > 1) return { kind: 'same', matches: [...matches] };
  return matches.length ? { kind: 'typed', matches: [...matches] } : { kind: 'none' };
}

/**
 * The devices heard, matched: an exact match first, then likely ones, then devices with no
 * saved code; nearest first within each.
 */
export function nearbyRows(sightings: readonly Sighting[], devices: readonly Device[]): NearbyRow[] {
  const rank = (row: NearbyRow) => (row.matches[0]?.kind === 'exact' ? 0 : row.matches.length ? 1 : 2);
  return sightings
    .map((sighting) => ({ sighting, matches: matchMatterAdvertisement(sighting.advertisement, devices) }))
    .sort((a, b) => rank(a) - rank(b) || b.sighting.rssi - a.sighting.rssi);
}
