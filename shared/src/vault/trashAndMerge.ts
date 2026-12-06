import { MAX_CODES_PER_DEVICE, type Device } from '../schemas.js';
import { sameCode, isDuplicateCodeError, matterIdentity, reparse, type CodeIdentity } from './codeRules.js';
import { VaultError } from './errors.js';
import { type SqlValue } from './sql.js';
import { DeviceWriteStore } from './deviceWrites.js';
import type { RestoreResult, PurgedDevice, CopyPhoto } from './storeTypes.js';

/** Fields copied from another device in a merge, only when the kept device has none. */
const MERGE_FILL_COLUMNS = [
  'name',
  'area_id',
  'category_id',
  'location_detail',
  'manufacturer',
  'model',
  'serial_number',
  'purchase_date',
] as const;

/** Merging devices into one, and Trash: moving devices there, restoring them, and purging. */
export abstract class TrashAndMergeStore extends DeviceWriteStore {
  /**
   * Folds `sourceIds` into `targetId`: one device with every sticker's code. Typically a
   * device scanned twice, once per sticker (Matter and HomeKit).
   *
   * - Codes move to the kept device, after its own, without repeats (at most MAX_CODES_PER_DEVICE).
   * - A field the kept device leaves empty is filled from the others, in the order given.
   *   Notes are combined; tags are combined; a favorite stays a favorite.
   * - A photo is copied over (by `copyPhoto`) when the kept device has none.
   * - The other devices go to Trash with their codes, as a backup. Trash won't restore them
   *   while the kept device holds those codes (the usual duplicate check).
   */
  mergeDevices(targetId: string, sourceIds: string[], copyPhoto?: CopyPhoto): Device {
    const ids = [...new Set(sourceIds)].filter((id) => id !== targetId);
    if (ids.length === 0) throw new VaultError('NOTHING_TO_MERGE', 'Choose at least one other device to merge.');
    const target = this.getDevice(targetId);
    const sources = ids.map((id) => this.getDevice(id));
    if (!target || sources.some((d) => !d)) {
      throw new VaultError('NOT_FOUND', 'One of these devices no longer exists.');
    }
    const others = sources as Device[];

    // Each code once: a sticker scanned on one device and typed on another is one code.
    const codes: CodeIdentity[] = [];
    for (const d of [target, ...others]) {
      for (const c of d.codes) {
        if (codes.some((kept) => sameCode(kept, c))) continue;
        codes.push({ protocol: c.protocol, qrPayload: c.qrPayload, manualCode: c.manualCode });
      }
    }
    if (codes.length > MAX_CODES_PER_DEVICE) {
      throw new VaultError(
        'TOO_MANY_CODES',
        `Together these devices have ${codes.length} codes; a device can hold up to ${MAX_CODES_PER_DEVICE}.`
      );
    }
    const newCodes = codes.slice(target.codes.length);

    const fillRow = (id: string) =>
      this.db.get<Record<string, string | null>>(
        `SELECT ${MERGE_FILL_COLUMNS.join(', ')} FROM devices WHERE id = ?`,
        id
      )!;
    const targetRow = fillRow(target.id);
    const sourceRows = others.map((s) => fillRow(s.id));
    const fills: Record<string, string> = {};
    for (const col of MERGE_FILL_COLUMNS) {
      if (targetRow[col]?.toString().trim()) continue;
      const value = sourceRows.map((r) => r[col]).find((v) => v?.toString().trim());
      if (value) fills[col] = value;
    }
    // A filled area or category must still exist (it would, but a merge must never trip a FK).
    if (fills.area_id && !this.db.get('SELECT 1 FROM areas WHERE id = ?', fills.area_id)) delete fills.area_id;
    if (fills.category_id && !this.db.get('SELECT 1 FROM categories WHERE id = ?', fills.category_id)) {
      delete fills.category_id;
    }

    const notes = [target, ...others]
      .map((d) => d.notes?.trim())
      .filter((n): n is string => Boolean(n))
      .filter((n, i, all) => all.indexOf(n) === i)
      .join('\n\n');

    // Photos: copied, not moved, since the trashed device keeps its own until it's purged.
    const photos: Record<string, string> = {};
    if (copyPhoto) {
      for (const [kind, key, col] of [
        ['sticker', 'stickerImagePath', 'sticker_image_path'],
        ['device', 'deviceImagePath', 'device_image_path'],
      ] as const) {
        if (target[key]) continue;
        const from = others.find((s) => s[key])?.[key];
        const copied = from ? copyPhoto(from, target.id, kind) : null;
        if (copied) photos[col] = copied;
      }
    }

    const { vendorId, productId } = matterIdentity(codes.map(reparse));
    const now = this.after(target.updatedAt);
    this.db.transaction(() => {
      // Trash first: a live code may belong to one device only, so the others must let go of
      // their codes (the trigger marks them trashed) before the kept device takes copies.
      this.softDelete(others.map((s) => s.id));
      this.insertCodes(target.id, newCodes, target.codes.length, now);

      const sets = ['notes = ?', 'is_favorite = ?', 'vendor_id = ?', 'product_id = ?', 'updated_at = ?'];
      const values: SqlValue[] = [
        notes || null,
        [target, ...others].some((d) => d.isFavorite) ? 1 : 0,
        vendorId,
        productId,
        now,
      ];
      for (const [col, value] of [...Object.entries(fills), ...Object.entries(photos)]) {
        sets.push(`${col} = ?`);
        values.push(value);
      }
      this.db.run(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`, ...values, target.id);
      for (const s of others) {
        for (const t of s.tags) {
          this.db.run('INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)', target.id, t.id);
        }
      }
      // Ids from other systems move to the kept device, so the system that sent one finds the
      // kept device, not one in Trash. Where the kept device already has an id from that system,
      // its own stays (and the first device's otherwise). The others let go of theirs.
      const moving = new Map<string, string>();
      for (const s of others) {
        for (const e of s.external) {
          if (!moving.has(e.source) && !target.external.some((t) => t.source === e.source)) moving.set(e.source, e.id);
        }
        this.db.run('DELETE FROM device_external_ids WHERE device_id = ?', s.id);
      }
      for (const [source, id] of moving) this.claimExternalId(target.id, source, id);
    });
    return this.getDevice(target.id)!;
  }

  // ---------------------------------------------------------------- Trash

  /** Moves live devices to Trash. Returns the ids that were actually moved. */
  softDelete(ids: string[]): string[] {
    const now = this.now();
    const moved: string[] = [];
    this.db.transaction(() => {
      for (const id of new Set(ids)) {
        const { changes } = this.db.run(
          'UPDATE devices SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
          now,
          now,
          id
        );
        if (changes > 0) moved.push(id);
      }
    });
    return moved;
  }

  /**
   * Brings a device back from Trash. Refuses when a live device already holds the same
   * pairing code (it may have been re-added while this one was in Trash).
   */
  restore(id: string): RestoreResult {
    if (!this.db.get('SELECT 1 FROM devices WHERE id = ? AND deleted_at IS NOT NULL', id)) {
      return { ok: false, reason: 'not_found' };
    }
    const codes = this.db.all<CodeIdentity>(
      'SELECT protocol, qr_payload AS qrPayload, manual_code AS manualCode FROM pairing_codes WHERE device_id = ?',
      id
    );
    const conflict = this.findBlockingOwner(codes, id);
    if (conflict) return { ok: false, reason: 'duplicate', existingDeviceId: conflict };
    try {
      // The trigger on deleted_at makes the device's codes live again with it.
      this.db.run('UPDATE devices SET deleted_at = NULL, updated_at = ? WHERE id = ?', this.now(), id);
    } catch (err) {
      if (isDuplicateCodeError(err)) {
        return { ok: false, reason: 'duplicate', existingDeviceId: this.findBlockingOwner(codes, id) ?? '' };
      }
      throw err;
    }
    return { ok: true };
  }

  /** Restores several devices (Undo after a bulk delete), reporting the ones a live device blocks. */
  restoreMany(ids: string[]): { restored: string[]; conflicts: { id: string; existingDeviceId: string }[] } {
    const restored: string[] = [];
    const conflicts: { id: string; existingDeviceId: string }[] = [];
    this.db.transaction(() => {
      for (const id of new Set(ids)) {
        const result = this.restore(id);
        if (result.ok) restored.push(id);
        else if (result.reason === 'duplicate') conflicts.push({ id, existingDeviceId: result.existingDeviceId });
      }
    });
    return { restored, conflicts };
  }

  /**
   * Removes trashed devices for good (rows, codes and tag links). Only ever touches devices
   * already in Trash. No ids empties the Trash; `olderThan` limits it to devices deleted
   * before that time. Returns what went, so the caller can delete the photo files.
   */
  purge(opts: { ids?: string[]; olderThan?: string } = {}): PurgedDevice[] {
    const select = `SELECT id, sticker_image_path AS sticker, device_image_path AS device
                    FROM devices WHERE deleted_at IS NOT NULL`;
    const rows = opts.ids
      ? opts.ids
          .map((id) => this.db.get<PurgedDevice>(`${select} AND id = ?`, id))
          .filter((r): r is PurgedDevice => Boolean(r))
      : opts.olderThan
        ? this.db.all<PurgedDevice>(`${select} AND deleted_at < ?`, opts.olderThan)
        : this.db.all<PurgedDevice>(select);
    if (rows.length === 0) return [];
    const purged: PurgedDevice[] = [];
    this.db.transaction(() => {
      for (const row of rows) {
        if (this.db.run('DELETE FROM devices WHERE id = ? AND deleted_at IS NOT NULL', row.id).changes > 0) {
          purged.push(row);
        }
      }
    });
    return purged;
  }
}
