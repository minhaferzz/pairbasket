import type { z } from 'zod';
import { PairingCodeError, parsePairingInput, type ParsedPairingCode } from '../codes.js';
import { hasProtocol, matchesSearch } from '../deviceFilters.js';
import {
  CreateAreaSchema,
  CreateCategorySchema,
  CreateDeviceSchema,
  CreateTagSchema,
  ImportBundleSchema,
  MAX_CODES_PER_DEVICE,
  PairingCodeInputSchema,
  UpdateAreaSchema,
  UpdateCategorySchema,
  UpdateDeviceSchema,
  upgradeExportBundle,
  type Area,
  type Category,
  type Device,
  type DeviceStatus,
  type ExportBundle,
  type PairingCodeInput,
  type Protocol,
  type Tag,
} from '../schemas.js';
import {
  assertDistinct,
  sameCode,
  isDuplicateCodeError,
  isForeignKeyError,
  matterIdentity,
  parseCodeInputs,
  reparse,
  toPairingCode,
  type CodeIdentity,
  type StoredCodeRow,
} from './codeRules.js';
import { VaultError, duplicateError, invalidReferenceError } from './errors.js';
import { placeholders, type SqlDb, type SqlValue } from './sql.js';

export type CreateDeviceInput = z.input<typeof CreateDeviceSchema>;
export type UpdateDeviceInput = z.input<typeof UpdateDeviceSchema>;
export type CreateAreaInput = z.input<typeof CreateAreaSchema>;
export type UpdateAreaInput = z.input<typeof UpdateAreaSchema>;
export type CreateCategoryInput = z.input<typeof CreateCategorySchema>;
export type UpdateCategoryInput = z.input<typeof UpdateCategorySchema>;

export interface BulkUpdateInput {
  areaId?: string | null;
  categoryId?: string | null;
  status?: DeviceStatus;
  addTags?: string[];
}

export interface DeviceQuery {
  /** Delta sync: devices changed after this time, including ones moved to Trash. */
  updatedSince?: string;
  unsorted?: boolean;
  areaId?: string;
  categoryId?: string;
  tag?: string;
  status?: DeviceStatus;
  protocol?: Protocol;
  q?: string;
}

export interface CodeOwner {
  deviceId: string;
  /** False only for a HomeKit setup code matched by digits, not QR (see ParseResponse). */
  blocking: boolean;
}

export type RestoreResult =
  | { ok: true }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'duplicate'; existingDeviceId: string };

/** A device removed for good, with the photo files the caller should now delete. */
export interface PurgedDevice {
  id: string;
  sticker: string | null;
  device: string | null;
}

export interface ImportOptions {
  dryRun: boolean;
  strategy: 'skip' | 'overwrite';
}

export interface ImportSummary {
  dryRun: boolean;
  strategy: 'skip' | 'overwrite';
  totalInFile: number;
  added: number;
  updated: number;
  skipped: number;
  /** Devices that were in Trash and came back because the file contains them. */
  restored: number;
  invalid: number;
  areasCreated: number;
  categoriesCreated: number;
}

export interface VaultStats {
  total: number;
  /** Live devices missing a name, area or category (the Incomplete filter), retired ones aside. */
  unsorted: number;
  trashed: number;
  /** The latest change to any device or list, or null for an empty vault. */
  lastModified: string | null;
}

/** Copies a photo onto the merged device and returns its new path, or null if it couldn't. */
export type CopyPhoto = (fromPath: string, targetId: string, kind: 'sticker' | 'device') => string | null;

export interface VaultStoreOptions {
  newId: () => string;
  /** The current time as ISO-8601 UTC. */
  now?: () => string;
}

interface DeviceRow {
  id: string;
  name: string | null;
  vendorId: number | null;
  productId: number | null;
  categoryId: string | null;
  areaId: string | null;
  locationDetail: string | null;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  status: DeviceStatus;
  isFavorite: number;
  notes: string | null;
  stickerImagePath: string | null;
  deviceImagePath: string | null;
  purchaseDate: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

const DEVICE_COLUMNS = `
  d.id, d.name, d.vendor_id AS vendorId, d.product_id AS productId, d.category_id AS categoryId,
  d.area_id AS areaId, d.location_detail AS locationDetail, d.manufacturer, d.model,
  d.serial_number AS serialNumber, d.status, d.is_favorite AS isFavorite, d.notes,
  d.sticker_image_path AS stickerImagePath, d.device_image_path AS deviceImagePath,
  d.purchase_date AS purchaseDate, d.created_at AS createdAt, d.updated_at AS updatedAt,
  d.deleted_at AS deletedAt`;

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

/** Above this many ids, one full scan beats a long IN list (and stays under SQLite's parameter limit). */
const IN_LIST_MAX = 500;

const trimOrNull = (value: string | null | undefined) => value?.trim() || null;
const lower = (value: string) => value.trim().toLowerCase();

/**
 * Every rule for reading and changing a vault: devices and their codes, Trash, merge,
 * areas, categories, tags, export and import. The server's API and the phone's local vault
 * both run on it, so a duplicate code or a merge comes out the same everywhere.
 *
 * Methods are synchronous and throw VaultError for anything the user can fix. Maker and
 * model lookups and photo files are the caller's job: they need the network or a disk.
 */
export class VaultStore {
  private readonly newId: () => string;
  private readonly now: () => string;

  constructor(
    readonly db: SqlDb,
    options: VaultStoreOptions
  ) {
    this.newId = options.newId;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /**
   * Now, or a millisecond after `previous` when the clock hasn't moved past it. Delta sync
   * (`updatedSince`) has to see every change, so a device's updated_at only goes forward,
   * even for two edits within one millisecond.
   */
  private after(previous: string): string {
    const now = this.now();
    return now > previous ? now : new Date(Date.parse(previous) + 1).toISOString();
  }

  // ---------------------------------------------------------------- reading devices

  /** Live devices only, unless includeDeleted: a trashed device is "not found" to every write. */
  getDevice(id: string, opts: { includeDeleted?: boolean } = {}): Device | null {
    const row = this.db.get<DeviceRow>(
      `SELECT ${DEVICE_COLUMNS} FROM devices d WHERE d.id = ?${opts.includeDeleted ? '' : ' AND d.deleted_at IS NULL'}`,
      id
    );
    return row ? this.hydrate([row])[0]! : null;
  }

  /** Several devices by id, trashed ones too (for sync); missing ids are left out. */
  getDevices(ids: string[]): Device[] {
    if (ids.length === 0) return [];
    const rows: DeviceRow[] = [];
    for (let i = 0; i < ids.length; i += IN_LIST_MAX) {
      const chunk = ids.slice(i, i + IN_LIST_MAX);
      rows.push(
        ...this.db.all<DeviceRow>(
          `SELECT ${DEVICE_COLUMNS} FROM devices d WHERE d.id IN (${placeholders(chunk.length)})`,
          ...chunk
        )
      );
    }
    return this.hydrate(rows);
  }

  private requireDevice(id: string, opts: { includeDeleted?: boolean } = {}): Device {
    const device = this.getDevice(id, opts);
    if (!device) throw new VaultError('NOT_FOUND', 'Device not found');
    return device;
  }

  listDevices(query: DeviceQuery = {}): Device[] {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (query.updatedSince) {
      // Delta sync: include tombstones (deletedAt set) so clients can drop trashed devices.
      clauses.push('d.updated_at > ?');
      params.push(query.updatedSince);
    } else {
      clauses.push('d.deleted_at IS NULL');
    }
    if (query.unsorted) {
      // Same definition as the shared isIncomplete() (the "Incomplete" filter); parity is tested.
      clauses.push(
        "(d.status <> 'retired' AND (d.name IS NULL OR TRIM(d.name) = '' OR d.area_id IS NULL OR d.category_id IS NULL))"
      );
    }
    if (query.areaId) {
      clauses.push('d.area_id = ?');
      params.push(query.areaId);
    }
    if (query.categoryId) {
      clauses.push('d.category_id = ?');
      params.push(query.categoryId);
    }
    if (query.status) {
      clauses.push('d.status = ?');
      params.push(query.status);
    }
    if (query.tag) {
      clauses.push(
        'EXISTS (SELECT 1 FROM device_tags dt JOIN tags t ON t.id = dt.tag_id WHERE dt.device_id = d.id AND LOWER(t.name) = LOWER(?))'
      );
      params.push(query.tag);
    }
    const rows = this.db.all<DeviceRow>(
      `SELECT ${DEVICE_COLUMNS} FROM devices d WHERE ${clauses.join(' AND ')} ORDER BY d.updated_at DESC`,
      ...params
    );
    let devices = this.hydrate(rows);
    if (query.protocol) devices = devices.filter((d) => hasProtocol(d, query.protocol!));
    // Search uses the shared matchesSearch(), the same function the apps filter with.
    if (query.q?.trim()) {
      const areaNames = new Map(this.listAreas().map((a) => [a.id, a.name]));
      const categoryNames = new Map(this.listCategories().map((c) => [c.id, c.name]));
      devices = devices.filter((d) =>
        matchesSearch(d, query.q!, {
          areaName: d.areaId ? areaNames.get(d.areaId) : null,
          categoryName: d.categoryId ? categoryNames.get(d.categoryId) : null,
        })
      );
    }
    return devices;
  }

  /** Devices in Trash, most recently deleted first. */
  listTrash(): Device[] {
    return this.hydrate(
      this.db.all<DeviceRow>(
        `SELECT ${DEVICE_COLUMNS} FROM devices d WHERE d.deleted_at IS NOT NULL ORDER BY d.deleted_at DESC`
      )
    );
  }

  stats(): VaultStats {
    const row = this.db.get<{ total: number; unsorted: number; trashed: number; lastModified: string | null }>(
      `SELECT
        COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS total,
        COALESCE(SUM(CASE WHEN deleted_at IS NULL AND status <> 'retired' AND (name IS NULL OR TRIM(name) = '' OR area_id IS NULL OR category_id IS NULL) THEN 1 ELSE 0 END), 0) AS unsorted,
        COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS trashed,
        -- Includes trashed rows on purpose: a delete bumps updated_at, so it moves lastModified.
        MAX(updated_at) AS lastModified
       FROM devices`
    )!;
    const listsModified = this.db.get<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'vault_modified_at'"
    )?.value;
    // ISO-8601 UTC strings compare correctly as text.
    const lastModified =
      [row.lastModified, listsModified]
        .filter((v): v is string => Boolean(v))
        .sort()
        .at(-1) ?? null;
    return { total: row.total, unsorted: row.unsorted, trashed: row.trashed, lastModified };
  }

  private hydrate(rows: DeviceRow[]): Device[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const small = ids.length <= IN_LIST_MAX;

    const tagSelect = `SELECT dt.device_id AS deviceId, t.id AS id, t.name AS name
       FROM device_tags dt JOIN tags t ON t.id = dt.tag_id`;
    const tagRows = small
      ? this.db.all<{ deviceId: string } & Tag>(
          `${tagSelect} WHERE dt.device_id IN (${placeholders(ids.length)}) ORDER BY t.name ASC`,
          ...ids
        )
      : this.db.all<{ deviceId: string } & Tag>(`${tagSelect} ORDER BY t.name ASC`);
    const tagsByDevice = groupBy(
      tagRows,
      (r) => r.deviceId,
      (r) => ({ id: r.id, name: r.name })
    );

    const codeSelect = `SELECT id, device_id AS deviceId, protocol, qr_payload AS qrPayload,
         manual_code AS manualCode, created_at AS createdAt FROM pairing_codes`;
    const codeOrder = 'ORDER BY device_id, sort_order, created_at, id';
    const codeRows = small
      ? this.db.all<StoredCodeRow & { deviceId: string }>(
          `${codeSelect} WHERE device_id IN (${placeholders(ids.length)}) ${codeOrder}`,
          ...ids
        )
      : this.db.all<StoredCodeRow & { deviceId: string }>(`${codeSelect} ${codeOrder}`);
    const codesByDevice = groupBy(codeRows, (r) => r.deviceId, toPairingCode);

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      codes: codesByDevice.get(row.id) ?? [],
      vendorId: row.vendorId,
      productId: row.productId,
      categoryId: row.categoryId,
      areaId: row.areaId,
      locationDetail: row.locationDetail,
      manufacturer: row.manufacturer,
      model: row.model,
      serialNumber: row.serialNumber,
      status: row.status,
      isFavorite: Boolean(row.isFavorite),
      notes: row.notes,
      stickerImagePath: row.stickerImagePath,
      deviceImagePath: row.deviceImagePath,
      purchaseDate: row.purchaseDate,
      tags: tagsByDevice.get(row.id) ?? [],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deletedAt: row.deletedAt ?? null,
    }));
  }

  // ---------------------------------------------------------------- duplicate codes

  /** The live device, other than `excludeDeviceId`, that already holds this code. */
  findCodeOwner(code: CodeIdentity, excludeDeviceId?: string): CodeOwner | null {
    const row = this.db.get<{ deviceId: string; qrMatch: number }>(
      `SELECT device_id AS deviceId,
              (qr_payload IS NOT NULL AND qr_payload = ?) AS qrMatch
       FROM pairing_codes
       WHERE protocol = ? AND device_deleted_at IS NULL AND device_id <> ?
         AND ((qr_payload IS NOT NULL AND qr_payload = ?) OR manual_code = ?)
       ORDER BY qrMatch DESC
       LIMIT 1`,
      code.qrPayload,
      code.protocol,
      excludeDeviceId ?? '',
      code.qrPayload,
      code.manualCode
    );
    if (!row) return null;
    return { deviceId: row.deviceId, blocking: code.protocol !== 'homekit' || row.qrMatch === 1 };
  }

  /** The first live device that blocks one of these codes, or null when all are free. */
  findBlockingOwner(codes: CodeIdentity[], excludeDeviceId?: string): string | null {
    for (const code of codes) {
      const owner = this.findCodeOwner(code, excludeDeviceId);
      if (owner?.blocking) return owner.deviceId;
    }
    return null;
  }

  /** Appends codes to a device. The device's current deleted_at is copied for the unique indexes. */
  private insertCodes(deviceId: string, codes: CodeIdentity[], startOrder: number, now: string): void {
    codes.forEach((code, i) => {
      this.db.run(
        `INSERT INTO pairing_codes (id, device_id, protocol, qr_payload, manual_code, sort_order, created_at, device_deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT deleted_at FROM devices WHERE id = ?))`,
        this.newId(),
        deviceId,
        code.protocol,
        code.qrPayload,
        code.manualCode,
        startOrder + i,
        now,
        deviceId
      );
    });
  }

  /** Runs a write, turning a unique-index refusal into the duplicate error for these codes. */
  private guardDuplicates<T>(codes: CodeIdentity[], excludeDeviceId: string | undefined, write: () => T): T {
    try {
      return this.db.transaction(write);
    } catch (err) {
      if (isDuplicateCodeError(err)) throw duplicateError(this.findBlockingOwner(codes, excludeDeviceId));
      throw err;
    }
  }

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
    });
    return this.getDevice(id, opts)!;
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
    const owner = this.findCodeOwner(code);
    if (owner?.blocking || (owner && owner.deviceId === id)) throw duplicateError(owner.deviceId);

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

  // ---------------------------------------------------------------- areas, categories, tags

  listAreas(): Area[] {
    return this.db.all<Area>(
      'SELECT id, name, floor, icon, sort_order AS sortOrder FROM areas ORDER BY sort_order ASC, name ASC'
    );
  }

  createArea(input: CreateAreaInput, opts: { id?: string } = {}): Area {
    const body = CreateAreaSchema.parse(input);
    if (this.db.get('SELECT id FROM areas WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1', body.name)) {
      throw new VaultError('DUPLICATE_AREA', 'An area with this name already exists.');
    }
    const area: Area = {
      id: opts.id ?? this.newId(),
      name: body.name,
      floor: body.floor ?? null,
      icon: body.icon ?? null,
      sortOrder: body.sortOrder ?? 0,
    };
    this.db.transaction(() => {
      this.db.run(
        'INSERT INTO areas (id, name, floor, icon, sort_order) VALUES (?, ?, ?, ?, ?)',
        area.id,
        area.name,
        area.floor ?? null,
        area.icon ?? null,
        area.sortOrder
      );
      this.touchLists();
    });
    return area;
  }

  updateArea(id: string, input: UpdateAreaInput): Area {
    const existing = this.db.get<Area>(
      'SELECT id, name, floor, icon, sort_order AS sortOrder FROM areas WHERE id = ?',
      id
    );
    if (!existing) throw new VaultError('NOT_FOUND', 'Area not found');
    const body = UpdateAreaSchema.parse(input);
    const name = body.name ?? existing.name;
    if (this.db.get('SELECT id FROM areas WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1', name, id)) {
      throw new VaultError('DUPLICATE_AREA', 'An area with this name already exists.');
    }
    const updated: Area = {
      id,
      name,
      floor: body.floor !== undefined ? body.floor : existing.floor,
      icon: body.icon !== undefined ? body.icon : existing.icon,
      sortOrder: body.sortOrder ?? existing.sortOrder,
    };
    this.db.transaction(() => {
      this.db.run(
        'UPDATE areas SET name = ?, floor = ?, icon = ?, sort_order = ? WHERE id = ?',
        updated.name,
        updated.floor ?? null,
        updated.icon ?? null,
        updated.sortOrder,
        id
      );
      this.touchLists();
    });
    return updated;
  }

  /** Deletes an area. Its devices keep everything else and show no area. */
  deleteArea(id: string): void {
    this.db.transaction(() => {
      // ON DELETE SET NULL changes these devices without touching updated_at, which would
      // hide the change from delta sync. Bump them in the same transaction.
      this.db.run('UPDATE devices SET updated_at = ? WHERE area_id = ?', this.now(), id);
      this.db.run('DELETE FROM areas WHERE id = ?', id);
      this.touchLists();
    });
  }

  listCategories(): Category[] {
    return this.db.all<Category>('SELECT id, name, icon, color FROM categories ORDER BY name ASC');
  }

  createCategory(input: CreateCategoryInput, opts: { id?: string } = {}): Category {
    const body = CreateCategorySchema.parse(input);
    if (this.db.get('SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1', body.name)) {
      throw new VaultError('DUPLICATE_CATEGORY', 'A category with this name already exists.');
    }
    const category: Category = {
      id: opts.id ?? this.newId(),
      name: body.name,
      icon: body.icon ?? null,
      color: body.color ?? null,
    };
    this.db.transaction(() => {
      this.db.run(
        'INSERT INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)',
        category.id,
        category.name,
        category.icon ?? null,
        category.color ?? null
      );
      this.touchLists();
    });
    return category;
  }

  updateCategory(id: string, input: UpdateCategoryInput): Category {
    const existing = this.db.get<Category>('SELECT id, name, icon, color FROM categories WHERE id = ?', id);
    if (!existing) throw new VaultError('NOT_FOUND', 'Category not found');
    const body = UpdateCategorySchema.parse(input);
    const name = body.name ?? existing.name;
    if (this.db.get('SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1', name, id)) {
      throw new VaultError('DUPLICATE_CATEGORY', 'A category with this name already exists.');
    }
    const updated: Category = {
      id,
      name,
      icon: body.icon !== undefined ? body.icon : existing.icon,
      color: body.color !== undefined ? body.color : existing.color,
    };
    this.db.transaction(() => {
      this.db.run(
        'UPDATE categories SET name = ?, icon = ?, color = ? WHERE id = ?',
        updated.name,
        updated.icon ?? null,
        updated.color ?? null,
        id
      );
      this.touchLists();
    });
    return updated;
  }

  deleteCategory(id: string): void {
    this.db.transaction(() => {
      this.db.run('UPDATE devices SET updated_at = ? WHERE category_id = ?', this.now(), id);
      this.db.run('DELETE FROM categories WHERE id = ?', id);
      this.touchLists();
    });
  }

  listTags(): Tag[] {
    return this.db.all<Tag>('SELECT id, name FROM tags ORDER BY name ASC');
  }

  /** The tag with this name (ignoring case), created if there is none. */
  createTag(input: { name: string }, opts: { id?: string } = {}): Tag {
    const { name } = CreateTagSchema.parse(input);
    const existing = this.db.get<Tag>('SELECT id, name FROM tags WHERE LOWER(name) = LOWER(?)', name);
    if (existing) return existing;
    const tag = { id: opts.id ?? this.newId(), name };
    this.db.transaction(() => {
      this.db.run('INSERT INTO tags (id, name) VALUES (?, ?)', tag.id, tag.name);
      this.touchLists();
    });
    return tag;
  }

  /**
   * Renames a tag. When another tag already has the new name (ignoring case), the two are
   * merged: devices with this tag get that one instead, and this tag is removed.
   */
  renameTag(id: string, input: { name: string }): Tag & { merged: boolean } {
    const { name } = CreateTagSchema.parse(input);
    if (!this.db.get('SELECT id FROM tags WHERE id = ?', id)) throw new VaultError('NOT_FOUND', 'Tag not found');
    const target = this.db.get<Tag>(
      'SELECT id, name FROM tags WHERE LOWER(name) = LOWER(?) AND id != ? LIMIT 1',
      name,
      id
    );
    this.db.transaction(() => {
      // The devices' tag list changes either way, so delta sync must hand them out again.
      this.db.run(
        'UPDATE devices SET updated_at = ? WHERE id IN (SELECT device_id FROM device_tags WHERE tag_id = ?)',
        this.now(),
        id
      );
      if (target) {
        this.db.run(
          'INSERT OR IGNORE INTO device_tags (device_id, tag_id) SELECT device_id, ? FROM device_tags WHERE tag_id = ?',
          target.id,
          id
        );
        this.db.run('DELETE FROM device_tags WHERE tag_id = ?', id);
        this.db.run('DELETE FROM tags WHERE id = ?', id);
      } else {
        this.db.run('UPDATE tags SET name = ? WHERE id = ?', name, id);
      }
      this.touchLists();
    });
    return target ? { ...target, merged: true } : { id, name, merged: false };
  }

  deleteTag(id: string): void {
    this.db.transaction(() => {
      this.db.run(
        'UPDATE devices SET updated_at = ? WHERE id IN (SELECT device_id FROM device_tags WHERE tag_id = ?)',
        this.now(),
        id
      );
      this.db.run('DELETE FROM tags WHERE id = ?', id);
      this.touchLists();
    });
  }

  /**
   * Areas, categories and tags have no updated_at of their own, so their edits are recorded
   * here and folded into stats().lastModified, which sync clients poll.
   */
  private touchLists(): void {
    this.db.run(
      `INSERT INTO settings (key, value) VALUES ('vault_modified_at', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      this.now()
    );
  }

  private tagIdFor(name: string): string {
    const row = this.db.get<{ id: string }>('SELECT id FROM tags WHERE LOWER(name) = LOWER(?)', name);
    if (row) return row.id;
    const id = this.newId();
    this.db.run('INSERT INTO tags (id, name) VALUES (?, ?)', id, name);
    return id;
  }

  /** Replaces a device's tags with these names, creating tags that don't exist yet. */
  private setDeviceTags(deviceId: string, tagNames: string[]): void {
    const clean = [...new Set(tagNames.map((t) => t.trim()).filter(Boolean))];
    this.db.run('DELETE FROM device_tags WHERE device_id = ?', deviceId);
    for (const name of clean) {
      this.db.run('INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)', deviceId, this.tagIdFor(name));
    }
  }

  /**
   * Resolves area and category references before a write. Without this a stale id (an area
   * deleted elsewhere, or a client working from an old list) would trip the foreign key.
   */
  private assertReferences(areaId: string | null | undefined, categoryId: string | null | undefined): void {
    if (areaId && !this.db.get('SELECT 1 FROM areas WHERE id = ?', areaId)) {
      throw invalidReferenceError('areaId', areaId);
    }
    if (categoryId && !this.db.get('SELECT 1 FROM categories WHERE id = ?', categoryId)) {
      throw invalidReferenceError('categoryId', categoryId);
    }
  }

  // ---------------------------------------------------------------- export and import

  /** Every live device and list, in the portable `vault.json` format. */
  exportBundle(appVersion: string): ExportBundle {
    const tagsByDevice = groupBy(
      this.db.all<{ deviceId: string; tagName: string }>(
        `SELECT dt.device_id AS deviceId, t.name AS tagName
         FROM device_tags dt JOIN tags t ON t.id = dt.tag_id ORDER BY t.name ASC`
      ),
      (r) => r.deviceId,
      (r) => r.tagName
    );
    const codesByDevice = groupBy(
      this.db.all<CodeIdentity & { deviceId: string }>(
        `SELECT c.device_id AS deviceId, c.protocol, c.qr_payload AS qrPayload, c.manual_code AS manualCode
         FROM pairing_codes c JOIN devices d ON d.id = c.device_id
         WHERE d.deleted_at IS NULL
         ORDER BY c.device_id, c.sort_order, c.created_at, c.id`
      ),
      (r) => r.deviceId,
      (r): CodeIdentity => ({ protocol: r.protocol, qrPayload: r.qrPayload, manualCode: r.manualCode })
    );
    const devices = this.db.all<DeviceRow>(
      `SELECT ${DEVICE_COLUMNS} FROM devices d WHERE d.deleted_at IS NULL ORDER BY d.created_at ASC`
    );
    return {
      schemaVersion: 2,
      exportedAt: this.now(),
      appVersion,
      areas: this.listAreas(),
      categories: this.listCategories(),
      tags: this.listTags(),
      devices: devices.map((d) => ({
        id: d.id,
        name: d.name,
        codes: codesByDevice.get(d.id) ?? [],
        vendorId: d.vendorId,
        productId: d.productId,
        categoryId: d.categoryId,
        areaId: d.areaId,
        locationDetail: d.locationDetail,
        manufacturer: d.manufacturer,
        model: d.model,
        serialNumber: d.serialNumber,
        status: d.status,
        isFavorite: Boolean(d.isFavorite),
        notes: d.notes,
        purchaseDate: d.purchaseDate,
        tags: tagsByDevice.get(d.id) ?? [],
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      })),
    };
  }

  /**
   * Restores a `vault.json` export (version 1 or 2). Areas and categories match by id, then
   * by name, so a file from another vault reuses this one's "Kitchen". A device matches by id,
   * then by code; `skip` keeps the vault's copy, `overwrite` takes the file's. A device only
   * in Trash comes back either way. `dryRun` counts without saving. Throws ZodError for a file
   * that isn't an export.
   */
  importBundle(rawBundle: unknown, options: ImportOptions): ImportSummary {
    const bundle = upgradeExportBundle(ImportBundleSchema.parse(rawBundle));
    const summary: ImportSummary = {
      dryRun: options.dryRun,
      strategy: options.strategy,
      totalInFile: bundle.devices.length,
      added: 0,
      updated: 0,
      skipped: 0,
      restored: 0,
      invalid: 0,
      areasCreated: 0,
      categoriesCreated: 0,
    };

    const run = () => {
      const areaIds = this.matchLists(
        bundle.areas,
        this.db.all<{ id: string; name: string }>('SELECT id, name FROM areas'),
        (a) => {
          summary.areasCreated++;
          if (!options.dryRun) {
            this.db.run(
              'INSERT OR IGNORE INTO areas (id, name, floor, icon, sort_order) VALUES (?, ?, ?, ?, ?)',
              a.id,
              a.name,
              a.floor ?? null,
              a.icon ?? null,
              a.sortOrder ?? 0
            );
          }
        }
      );
      const categoryIds = this.matchLists(
        bundle.categories,
        this.db.all<{ id: string; name: string }>('SELECT id, name FROM categories'),
        (c) => {
          summary.categoriesCreated++;
          if (!options.dryRun) {
            this.db.run(
              'INSERT OR IGNORE INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)',
              c.id,
              c.name,
              c.icon ?? null,
              c.color ?? null
            );
          }
        }
      );

      for (const item of bundle.devices) {
        // Re-parse every code: it normalizes formatting and drops anything unreadable.
        let codes: ParsedPairingCode[];
        try {
          codes = item.codes.map(reparse);
          assertDistinct(codes);
        } catch (err) {
          if (!(err instanceof PairingCodeError)) throw err;
          summary.invalid++;
          continue;
        }
        if (codes.length === 0) {
          summary.invalid++;
          continue;
        }
        const identity = matterIdentity(codes);
        const existing = this.findImportMatch(item.id, codes);
        const values = {
          name: item.name ?? null,
          vendorId: item.vendorId ?? identity.vendorId,
          productId: item.productId ?? identity.productId,
          categoryId: item.categoryId ? (categoryIds.get(item.categoryId) ?? null) : null,
          areaId: item.areaId ? (areaIds.get(item.areaId) ?? null) : null,
          serialNumber: item.serialNumber ?? identity.serialNumber,
        };

        // The file's device would collide with a different live device: for example a
        // backup row whose id matches device A while its code now belongs to device B.
        if (this.findBlockingOwner(codes, existing?.id ?? item.id)) {
          summary.skipped++;
          continue;
        }

        const deviceValues = (): SqlValue[] => [
          values.name,
          values.vendorId,
          values.productId,
          values.categoryId,
          values.areaId,
          item.locationDetail ?? null,
          item.manufacturer ?? null,
          item.model ?? null,
          values.serialNumber,
          item.status ?? 'active',
          item.isFavorite ? 1 : 0,
          item.notes ?? null,
          item.purchaseDate ?? null,
        ];

        if (existing) {
          // A match only in Trash isn't "existing" to the user: importing it brings it back.
          const fromTrash = existing.deletedAt !== null;
          if (options.strategy === 'skip' && !fromTrash) {
            summary.skipped++;
            continue;
          }
          if (fromTrash) summary.restored++;
          else summary.updated++;
          if (options.dryRun) continue;
          const now = this.now();
          // Old codes go first: reviving a device from Trash makes its codes live, and a
          // stale one could collide with another device and abort the whole import.
          this.db.run('DELETE FROM pairing_codes WHERE device_id = ?', existing.id);
          this.db.run(
            `UPDATE devices SET
              name = ?, vendor_id = ?, product_id = ?,
              category_id = ?, area_id = ?, location_detail = ?, manufacturer = ?, model = ?,
              serial_number = ?, status = ?, is_favorite = ?, notes = ?, purchase_date = ?, updated_at = ?,
              deleted_at = NULL
            WHERE id = ?`,
            ...deviceValues(),
            now,
            existing.id
          );
          this.insertCodes(existing.id, codes, 0, now);
          this.setDeviceTags(existing.id, item.tags ?? []);
        } else {
          summary.added++;
          if (options.dryRun) continue;
          const id = item.id || this.newId();
          const now = this.now();
          this.db.run(
            `INSERT INTO devices (
              id, name, vendor_id, product_id,
              category_id, area_id, location_detail, manufacturer, model, serial_number,
              status, is_favorite, notes, purchase_date, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            id,
            ...deviceValues(),
            item.createdAt || now,
            // Arrival time, not the file's: an imported device must show up in delta sync
            // even if it was last edited months ago elsewhere.
            now
          );
          this.insertCodes(id, codes, 0, now);
          this.setDeviceTags(id, item.tags ?? []);
        }
      }
    };

    if (options.dryRun) run();
    else {
      this.db.transaction(() => {
        run();
        this.touchLists();
      });
    }
    return summary;
  }

  /**
   * Maps a file's area or category ids to this vault's: the same id, else the same name
   * (ignoring case), else a new one made by `create`. Unknown ids map to nothing.
   */
  private matchLists<T extends { id: string; name: string }>(
    fromFile: T[],
    existing: { id: string; name: string }[],
    create: (item: T) => void
  ): Map<string, string> {
    const ids = new Map(existing.map((r) => [r.id, r.id]));
    const byName = new Map(existing.map((r) => [lower(r.name), r.id]));
    for (const item of fromFile) {
      if (ids.has(item.id)) continue;
      const sameName = byName.get(lower(item.name));
      if (sameName) {
        ids.set(item.id, sameName);
        continue;
      }
      create(item);
      ids.set(item.id, item.id);
      byName.set(lower(item.name), item.id);
    }
    return ids;
  }

  /** The device a file entry refers to: the same id, else a device holding one of its codes. Live wins over Trash. */
  private findImportMatch(
    id: string,
    codes: ParsedPairingCode[]
  ): { id: string; deletedAt: string | null } | undefined {
    const byId = this.db.get<{ id: string; deletedAt: string | null }>(
      'SELECT id, deleted_at AS deletedAt FROM devices WHERE id = ?',
      id
    );
    if (byId) return byId;
    for (const code of codes) {
      const byCode = this.db.get<{ id: string; deletedAt: string | null }>(
        `SELECT d.id, d.deleted_at AS deletedAt
         FROM pairing_codes c JOIN devices d ON d.id = c.device_id
         WHERE c.protocol = ?
           AND ((c.qr_payload IS NOT NULL AND c.qr_payload = ?) OR (c.protocol <> 'homekit' AND c.manual_code = ?))
         ORDER BY d.deleted_at IS NOT NULL
         LIMIT 1`,
        code.protocol,
        code.qrPayload,
        code.manualCode
      );
      if (byCode) return byCode;
    }
    return undefined;
  }
}

/** Runs a parse, turning PairingCodeError into the vault's INVALID_PAIRING_CODE. */
function parseCodes<T>(parse: () => T): T {
  try {
    return parse();
  } catch (err) {
    if (err instanceof PairingCodeError) {
      throw new VaultError('INVALID_PAIRING_CODE', err.message, err.protocol ? { protocol: err.protocol } : undefined);
    }
    throw err;
  }
}

function groupBy<R, V>(rows: R[], key: (row: R) => string, value: (row: R) => V): Map<string, V[]> {
  const map = new Map<string, V[]>();
  for (const row of rows) {
    const list = map.get(key(row));
    if (list) list.push(value(row));
    else map.set(key(row), [value(row)]);
  }
  return map;
}
