import { parsePairingInput, type ParsedPairingCode } from '../codes.js';
import {
  CreateDeviceSchema,
  MAX_CODES_PER_DEVICE,
  MAX_EXTERNAL_IDS,
  PairingCodeInputSchema,
  UpdateDeviceSchema,
  type Device,
  type ExternalChange,
  type PairingCodeInput,
} from '../schemas.js';
import { assertDistinct, isForeignKeyError, matterIdentity, parseCodeInputs, reparse, sameCode } from './codeRules.js';
import { VaultError, duplicateError, invalidReferenceError } from './errors.js';
import { type SqlValue } from './sql.js';
import { DeviceReadStore } from './deviceReads.js';
import { trimOrNull, parseCodes } from './storeBase.js';
import type { CreateDeviceInput, UpdateDeviceInput, BulkUpdateInput } from './storeTypes.js';

/** Creating and changing devices: their fields, codes, photos and bulk edits. */
export abstract class DeviceWriteStore extends DeviceReadStore {
  // ---------------------------------------------------------------- changing devices

  /**
   * Saves a new device. `lookup` is the maker and model found for its Matter vendor and
   * product id (see `lookupIdsFor`); typed values win over it. `id` keeps an id made elsewhere.
   */
  createDevice(
    input: CreateDeviceInput,
    opts: { id?: string; lookup?: { vendorName: string | null; productName: string | null } | null } = {}
  ): Device {
    const body = CreateDeviceSchema.parse(input);
    const codes = parseCodes(() => parseCodeInputs(body.codes));

    const dupId = this.findBlockingOwner(codes);
    if (dupId) throw duplicateError(dupId);
    this.assertReferences(body.areaId, body.categoryId);

    const { vendorId, productId, serialNumber: codeSerial } = matterIdentity(codes);
    const id = opts.id ?? this.newId();
    const now = this.now();

    this.guardDuplicates(codes, undefined, () => {
      this.db.run(
        `INSERT INTO devices (
          id, name, vendor_id, product_id,
          category_id, area_id, location_detail, manufacturer, model, serial_number,
          status, is_favorite, notes, purchase_date, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        trimOrNull(body.name),
        vendorId,
        productId,
        body.categoryId ?? null,
        body.areaId ?? null,
        trimOrNull(body.locationDetail),
        trimOrNull(body.manufacturer) ?? opts.lookup?.vendorName ?? null,
        trimOrNull(body.model) ?? opts.lookup?.productName ?? null,
        trimOrNull(body.serialNumber) ?? codeSerial,
        body.status,
        body.isFavorite ? 1 : 0,
        body.notes ?? null,
        body.purchaseDate ?? null,
        now,
        now
      );
      this.insertCodes(id, codes, 0, now);
      this.setDeviceTags(id, body.tagNames);
    });
    return this.getDevice(id)!;
  }

  /**
   * Edits a device. `includeDeleted` lets sync edit a device in Trash (it stays there); the
   * apps only ever edit live ones.
   */
  updateDevice(id: string, input: UpdateDeviceInput, opts: { includeDeleted?: boolean } = {}): Device {
    const existing = this.requireDevice(id, opts);
    const body = UpdateDeviceSchema.parse(input);

    // `codes` is the device's full new set: kept codes by id, new ones by payload.
    const newCodes: ParsedPairingCode[] = [];
    let keptIds: string[] | null = null;
    if (body.codes !== undefined) {
      const existingIds = new Set(existing.codes.map((code) => code.id));
      keptIds = [];
      for (const entry of body.codes) {
        if ('id' in entry) {
          if (!existingIds.has(entry.id)) {
            throw new VaultError('NOT_FOUND', 'That code is not on this device', { codeId: entry.id });
          }
          keptIds.push(entry.id);
        } else {
          newCodes.push(parseCodes(() => parsePairingInput(entry.payload, entry.protocol)));
        }
      }
      // The same code twice, among new codes or a new copy of a kept one.
      const kept = existing.codes.filter((code) => keptIds!.includes(code.id));
      parseCodes(() => assertDistinct([...kept, ...newCodes]));
    }

    this.assertReferences(body.areaId, body.categoryId);
    for (const change of body.external ?? []) {
      const holder = change.id ? this.externalIdHolder(change.source, change.id, id) : null;
      if (holder) {
        throw new VaultError('EXTERNAL_ID_TAKEN', 'Another device is already linked to that.', {
          existingDeviceId: holder,
          source: change.source,
        });
      }
    }
    if (body.external && this.externalCountAfter(id, body.external) > MAX_EXTERNAL_IDS) {
      throw new VaultError(
        'TOO_MANY_EXTERNAL_IDS',
        `A device can be linked to up to ${MAX_EXTERNAL_IDS} systems. Forget one first.`
      );
    }
    const dupId = this.findBlockingOwner(newCodes, id);
    if (dupId) throw duplicateError(dupId);

    // The Matter vendor/product id follow the codes when they change.
    let { vendorId, productId } = existing;
    if (keptIds) {
      const kept = parseCodes(() => existing.codes.filter((code) => keptIds!.includes(code.id)).map(reparse));
      ({ vendorId, productId } = matterIdentity([...kept, ...newCodes]));
    }

    const pick = <K extends keyof typeof body>(key: K, current: unknown) =>
      body[key] !== undefined ? body[key] : current;
    const now = this.after(existing.updatedAt);
    this.guardDuplicates(newCodes, id, () => {
      this.db.run(
        `UPDATE devices SET
          name = ?, vendor_id = ?, product_id = ?,
          category_id = ?, area_id = ?, location_detail = ?, manufacturer = ?, model = ?,
          serial_number = ?, status = ?, is_favorite = ?, notes = ?, purchase_date = ?, updated_at = ?
        WHERE id = ?`,
        body.name !== undefined ? trimOrNull(body.name) : existing.name,
        vendorId,
        productId,
        pick('categoryId', existing.categoryId) as string | null,
        pick('areaId', existing.areaId) as string | null,
        body.locationDetail !== undefined ? trimOrNull(body.locationDetail) : existing.locationDetail,
        body.manufacturer !== undefined ? trimOrNull(body.manufacturer) : existing.manufacturer,
        body.model !== undefined ? trimOrNull(body.model) : existing.model,
        body.serialNumber !== undefined ? trimOrNull(body.serialNumber) : existing.serialNumber,
        body.status ?? existing.status,
        (body.isFavorite ?? existing.isFavorite) ? 1 : 0,
        pick('notes', existing.notes) as string | null,
        pick('purchaseDate', existing.purchaseDate) as string | null,
        now,
        id
      );
      if (keptIds) {
        for (const code of existing.codes.filter((c) => !keptIds!.includes(c.id))) {
          this.db.run('DELETE FROM pairing_codes WHERE id = ? AND device_id = ?', code.id, id);
        }
        // Kept codes take the order the client sent; new ones follow.
        keptIds.forEach((codeId, i) => this.db.run('UPDATE pairing_codes SET sort_order = ? WHERE id = ?', i, codeId));
        this.insertCodes(id, newCodes, keptIds.length, now);
      }
      if (body.tagNames !== undefined) this.setDeviceTags(id, body.tagNames);
      for (const change of body.external ?? []) this.setExternalId(id, change.source, change.id);
    });
    return this.getDevice(id, opts)!;
  }

  /**
   * Changes a device's ids in other systems (live or in Trash), as sync sends them: a set that
   * another device's id from that source would clash with is left out, and the rest go ahead.
   * Not a change the user made here, so updated_at stays. Returns the sources left out.
   */
  applyExternalChanges(deviceId: string, changes: readonly ExternalChange[]): string[] {
    const skipped: string[] = [];
    this.db.transaction(() => {
      for (const change of changes) {
        const taken = change.id && this.externalIdHolder(change.source, change.id, deviceId);
        // A new system past the limit is left out too, as an edit here would refuse it.
        const tooMany = change.id && this.externalCountAfter(deviceId, [change]) > MAX_EXTERNAL_IDS;
        if (taken || tooMany) skipped.push(change.source);
        else this.setExternalId(deviceId, change.source, change.id);
      }
    });
    return skipped;
  }

  /** How many systems the device would be linked to after these changes. */
  private externalCountAfter(deviceId: string, changes: readonly ExternalChange[]): number {
    const sources = new Set(
      this.db
        .all<{ source: string }>('SELECT source FROM device_external_ids WHERE device_id = ?', deviceId)
        .map((r) => r.source)
    );
    for (const change of changes) {
      if (change.id) sources.add(change.source);
      else sources.delete(change.source);
    }
    return sources.size;
  }

  /** The device, other than `excludeDeviceId`, that has this id from this source (live or in Trash). */
  protected externalIdHolder(source: string, externalId: string, excludeDeviceId = ''): string | null {
    return (
      this.db.get<{ deviceId: string }>(
        'SELECT device_id AS deviceId FROM device_external_ids WHERE source = ? AND external_id = ? AND device_id <> ?',
        source,
        externalId,
        excludeDeviceId
      )?.deviceId ?? null
    );
  }

  /** The device's id from this source, or null. */
  protected externalIdOf(deviceId: string, source: string): string | null {
    return (
      this.db.get<{ id: string }>(
        'SELECT external_id AS id FROM device_external_ids WHERE device_id = ? AND source = ?',
        deviceId,
        source
      )?.id ?? null
    );
  }

  /** Sets a device's id from one source (replacing the one it had), or forgets it (null). No checks. */
  protected setExternalId(deviceId: string, source: string, externalId: string | null): void {
    if (externalId === null) {
      this.db.run('DELETE FROM device_external_ids WHERE device_id = ? AND source = ?', deviceId, source);
      return;
    }
    if (this.externalIdOf(deviceId, source) === externalId) return;
    this.db.run(
      `INSERT INTO device_external_ids (device_id, source, external_id) VALUES (?, ?, ?)
       ON CONFLICT (device_id, source) DO UPDATE SET external_id = excluded.external_id`,
      deviceId,
      source,
      externalId
    );
  }

  /**
   * Gives a device its id in another system (see DEVICE_EXTERNAL_IDS_SQL), unless it already has
   * one from that source or another device has that id from that source. Its ids from other
   * sources stay. Returns whether it did. Not a change the user made, so updated_at stays; sync
   * still sends the device again.
   */
  protected claimExternalId(deviceId: string, source: string, externalId: string | null | undefined): boolean {
    if (!externalId) return false;
    if (this.externalIdOf(deviceId, source) !== null) return false;
    const { count } = this.db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM device_external_ids WHERE device_id = ?',
      deviceId
    )!;
    if (count >= MAX_EXTERNAL_IDS) return false;
    if (this.externalIdHolder(source, externalId, deviceId)) return false;
    this.setExternalId(deviceId, source, externalId);
    return true;
  }

  /** Adds one code to a device (the Re-pair view's "Add a code"). */
  addCode(id: string, input: PairingCodeInput): Device {
    const existing = this.requireDevice(id);
    if (existing.codes.length >= MAX_CODES_PER_DEVICE) {
      throw new VaultError('TOO_MANY_CODES', `A device can hold up to ${MAX_CODES_PER_DEVICE} codes.`);
    }
    const { payload, protocol } = PairingCodeInputSchema.parse(input);
    const code = parseCodes(() => parsePairingInput(payload, protocol));
    // Here the device itself counts too: the same code twice on one device is a mistake.
    if (existing.codes.some((c) => sameCode(c, code))) throw duplicateError(id);
    const owner = this.findCodeOwner(code, id);
    if (owner?.blocking) throw duplicateError(owner.deviceId);

    const now = this.after(existing.updatedAt);
    this.guardDuplicates([code], undefined, () => {
      this.insertCodes(id, [code], existing.codes.length, now);
      if (existing.vendorId == null && code.protocol === 'matter') {
        const { vendorId, productId } = matterIdentity([code]);
        this.db.run('UPDATE devices SET vendor_id = ?, product_id = ? WHERE id = ?', vendorId, productId, id);
      }
      this.db.run('UPDATE devices SET updated_at = ? WHERE id = ?', now, id);
    });
    return this.getDevice(id)!;
  }

  /** Removes one code. A device keeps at least one: delete the device instead. */
  removeCode(id: string, codeId: string): Device {
    const existing = this.requireDevice(id);
    if (!existing.codes.some((code) => code.id === codeId)) {
      throw new VaultError('NOT_FOUND', 'That code is not on this device');
    }
    if (existing.codes.length === 1) {
      throw new VaultError('LAST_CODE', 'A device needs at least one code. Delete the device instead.');
    }
    const now = this.after(existing.updatedAt);
    this.db.transaction(() => {
      this.db.run('DELETE FROM pairing_codes WHERE id = ? AND device_id = ?', codeId, id);
      const { vendorId, productId } = matterIdentity(existing.codes.filter((c) => c.id !== codeId).map(reparse));
      this.db.run(
        'UPDATE devices SET vendor_id = ?, product_id = ?, updated_at = ? WHERE id = ?',
        vendorId,
        productId,
        now,
        id
      );
    });
    return this.getDevice(id)!;
  }

  /** Sets a device's photo path (null removes it). Returns the path it replaced. */
  setPhotoPath(id: string, kind: 'sticker' | 'device', path: string | null): string | null {
    const existing = this.requireDevice(id);
    const col = kind === 'sticker' ? 'sticker_image_path' : 'device_image_path';
    this.db.run(`UPDATE devices SET ${col} = ?, updated_at = ? WHERE id = ?`, path, this.after(existing.updatedAt), id);
    return kind === 'sticker' ? existing.stickerImagePath : existing.deviceImagePath;
  }

  /** Area, category or status for several devices, and tags added to them. Returns how many changed. */
  bulkUpdate(ids: string[], changes: BulkUpdateInput): number {
    this.assertReferences(changes.areaId, changes.categoryId);
    const sets = ['updated_at = ?'];
    const values: SqlValue[] = [this.now()];
    if (changes.areaId !== undefined) {
      sets.push('area_id = ?');
      values.push(changes.areaId);
    }
    if (changes.categoryId !== undefined) {
      sets.push('category_id = ?');
      values.push(changes.categoryId);
    }
    if (changes.status !== undefined) {
      sets.push('status = ?');
      values.push(changes.status);
    }
    const tagNames = [...new Set((changes.addTags ?? []).map((t) => t.trim()).filter(Boolean))];

    try {
      return this.db.transaction(() => {
        const tagIds = tagNames.map((name) => this.tagIdFor(name));
        let updated = 0;
        for (const id of ids) {
          if (!this.db.get('SELECT id FROM devices WHERE id = ? AND deleted_at IS NULL', id)) continue;
          this.db.run(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`, ...values, id);
          for (const tid of tagIds) {
            this.db.run('INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)', id, tid);
          }
          updated++;
        }
        return updated;
      });
    } catch (err) {
      // An area or category deleted between the check and the write.
      if (isForeignKeyError(err)) {
        throw changes.areaId
          ? invalidReferenceError('areaId', changes.areaId)
          : invalidReferenceError('categoryId', changes.categoryId ?? '');
      }
      throw err;
    }
  }
}
