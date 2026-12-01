import fs from 'node:fs';
import path from 'node:path';
import { MAX_CODES_PER_DEVICE, parsePairingInput, type Device } from '@mattervault/shared';
import type Database from 'better-sqlite3';
import { assertDistinct, insertCodes, matterIdentity, type CodeIdentity } from './codes.js';
import type { TrashService } from './trash.js';

export type MergeResult =
  | { ok: true }
  | { ok: false; status: 404 | 422; code: string; message: string };

/** Fields copied from another device only when the kept device has none. */
const FILL_COLUMNS = [
  'name',
  'room_id',
  'category_id',
  'location_detail',
  'manufacturer',
  'model',
  'serial_number',
  'purchase_date',
] as const;

/**
 * Folds `sources` into `target`: one device with every sticker's code. Typically a device
 * scanned twice, once per sticker (Matter and HomeKit), while scanning several at once.
 *
 * - Codes move to the kept device, after its own, without repeats (at most MAX_CODES_PER_DEVICE).
 * - A field the kept device leaves empty is filled from the others, in the order given.
 *   Notes are combined; tags are combined; a favorite stays a favorite.
 * - A photo is copied over when the kept device has none.
 * - The other devices go to Trash with their codes, as a backup. Trash won't restore them
 *   while the kept device holds those codes (the usual duplicate check).
 */
export function mergeDevices(
  sqlite: Database.Database,
  trash: TrashService,
  uploadsDir: string,
  target: Device,
  sources: Device[]
): MergeResult {
  const codes: CodeIdentity[] = [];
  const seen = new Set<string>();
  for (const d of [target, ...sources]) {
    for (const c of d.codes) {
      const key = `${c.protocol}:${c.qrPayload ?? c.manualCode}`;
      if (seen.has(key)) continue;
      seen.add(key);
      codes.push({ protocol: c.protocol, qrPayload: c.qrPayload, manualCode: c.manualCode });
    }
  }
  if (codes.length > MAX_CODES_PER_DEVICE) {
    return {
      ok: false,
      status: 422,
      code: 'TOO_MANY_CODES',
      message: `Together these devices have ${codes.length} codes; a device can hold up to ${MAX_CODES_PER_DEVICE}.`,
    };
  }
  assertDistinct(codes);
  const newCodes = codes.slice(target.codes.length);

  const row = sqlite.prepare(`SELECT ${FILL_COLUMNS.join(', ')} FROM devices WHERE id = ?`);
  const targetRow = row.get(target.id) as Record<string, string | null>;
  const fills: Record<string, string> = {};
  for (const col of FILL_COLUMNS) {
    if (targetRow[col]?.toString().trim()) continue;
    for (const s of sources) {
      const value = (row.get(s.id) as Record<string, string | null>)[col];
      if (value?.toString().trim()) {
        fills[col] = value;
        break;
      }
    }
  }
  // A filled room or category must still exist (it would, but a merge must never trip a FK).
  for (const [col, table] of [
    ['room_id', 'rooms'],
    ['category_id', 'categories'],
  ] as const) {
    if (fills[col] && !sqlite.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(fills[col])) delete fills[col];
  }

  const notes = [target, ...sources]
    .map((d) => d.notes?.trim())
    .filter((n): n is string => Boolean(n))
    .filter((n, i, all) => all.indexOf(n) === i)
    .join('\n\n');

  // Photos: copy, don't move, since the trashed device keeps its own until it's purged.
  const now = new Date().toISOString();
  const photos: Record<string, string> = {};
  for (const [kind, key, col] of [
    ['sticker', 'stickerImagePath', 'sticker_image_path'],
    ['device', 'deviceImagePath', 'device_image_path'],
  ] as const) {
    if (target[key]) continue;
    const from = sources.find((s) => s[key])?.[key];
    if (!from) continue;
    const src = path.join(uploadsDir, path.basename(from));
    if (!fs.existsSync(src)) continue;
    const filename = `${target.id}-${kind}-${Date.now()}${path.extname(from)}`;
    fs.copyFileSync(src, path.join(uploadsDir, filename));
    photos[col] = filename;
  }

  const finalCodes = codes.map((c) => parsePairingInput(c.qrPayload ?? c.manualCode, c.protocol));
  const { vendorId, productId } = matterIdentity(finalCodes);

  sqlite.transaction(() => {
    // Trash first: a live code may belong to one device only, so the others must let go of
    // their codes (the trigger marks them trashed) before the kept device takes copies.
    trash.softDelete(sources.map((s) => s.id));
    insertCodes(sqlite, target.id, newCodes, { startOrder: target.codes.length, now });

    const sets: string[] = ['notes = ?', 'is_favorite = ?', 'vendor_id = ?', 'product_id = ?', 'updated_at = ?'];
    const values: unknown[] = [
      notes || null,
      [target, ...sources].some((d) => d.isFavorite) ? 1 : 0,
      vendorId,
      productId,
      now,
    ];
    for (const [col, value] of [...Object.entries(fills), ...Object.entries(photos)]) {
      sets.push(`${col} = ?`);
      values.push(value);
    }
    sqlite.prepare(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`).run(...values, target.id);

    const link = sqlite.prepare('INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)');
    for (const s of sources) for (const t of s.tags) link.run(target.id, t.id);
  })();

  return { ok: true };
}
