import type { Device, Protocol } from './schemas.js';

/**
 * The single definition of how devices are filtered, shared by the web client (which
 * filters locally for instant search) and the server's `GET /api/v1/devices` (which the
 * mobile app uses). Keeping one implementation means the two can never disagree about
 * which devices a filter returns (MV-14).
 */

export type MissingField = 'name' | 'room' | 'category';

type FilterableDevice = Pick<
  Device,
  | 'name'
  | 'roomId'
  | 'categoryId'
  | 'status'
  | 'manufacturer'
  | 'model'
  | 'locationDetail'
  | 'codes'
  | 'serialNumber'
  | 'notes'
  | 'tags'
>;

export function getMissingFields(d: Pick<Device, 'name' | 'roomId' | 'categoryId'>): MissingField[] {
  const missing: MissingField[] = [];
  if (!d.name?.trim()) missing.push('name');
  if (!d.roomId) missing.push('room');
  if (!d.categoryId) missing.push('category');
  return missing;
}

/**
 * "Incomplete" (the web's chip, the API's `?unsorted=true`, and `meta.unsortedCount`):
 * missing a name, room, or category. A retired device is finished with, so it never is.
 */
export function isIncomplete(d: Pick<Device, 'name' | 'roomId' | 'categoryId' | 'status'>): boolean {
  return d.status !== 'retired' && getMissingFields(d).length > 0;
}

export interface SearchContext {
  roomName?: string | null;
  categoryName?: string | null;
}

/**
 * Free-text search: a case-insensitive substring match against the device's own text
 * fields, its tag names, and the names of its room and category. Characters such as
 * `%` and `_` are matched literally.
 */
export function matchesSearch(d: FilterableDevice, query: string, ctx: SearchContext = {}): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    d.name,
    d.manufacturer,
    d.model,
    d.locationDetail,
    // Each code as printed and as bare digits, so 3497-011-2332 and 34970112332 both match.
    ...d.codes.flatMap((c) => [c.manualCode, c.manualCode.replace(/[\s-]+/g, '')]),
    d.serialNumber,
    d.notes,
    ctx.roomName,
    ctx.categoryName,
    ...d.tags.map((t) => t.name),
  ]
    .filter(Boolean)
    // Joined with spaces, as the web search always did: a multi-word query matches as one
    // phrase, so it can span two fields only where they sit next to each other above.
    .join(' ')
    .toLowerCase();
  return haystack.includes(q);
}

/** Devices holding at least one code for the protocol (the Protocol filter). */
export function hasProtocol(d: Pick<Device, 'codes'>, protocol: Protocol): boolean {
  return d.codes.some((c) => c.protocol === protocol);
}
