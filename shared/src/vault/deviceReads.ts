import { hasProtocol, matchesSearch } from '../deviceFilters.js';
import { type Device, type Tag } from '../schemas.js';
import { isDuplicateCodeError, toPairingCode, type CodeIdentity, type StoredCodeRow } from './codeRules.js';
import { VaultError, duplicateError } from './errors.js';
import { placeholders, type SqlValue } from './sql.js';
import { ListStore } from './lists.js';
import { type DeviceRow, DEVICE_COLUMNS, IN_LIST_MAX, groupBy } from './storeBase.js';
import type { DeviceQuery, CodeOwner, VaultStats } from './storeTypes.js';

/** Reading devices (one, several, filtered, Trash, stats), and finding who already holds a code. */
export abstract class DeviceReadStore extends ListStore {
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

  protected requireDevice(id: string, opts: { includeDeleted?: boolean } = {}): Device {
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

  protected hydrate(rows: DeviceRow[]): Device[] {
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

    const externalSelect = `SELECT device_id AS deviceId, source, external_id AS id FROM device_external_ids`;
    const externalRows = small
      ? this.db.all<{ deviceId: string; source: string; id: string }>(
          `${externalSelect} WHERE device_id IN (${placeholders(ids.length)}) ORDER BY source`,
          ...ids
        )
      : this.db.all<{ deviceId: string; source: string; id: string }>(`${externalSelect} ORDER BY source`);
    const externalByDevice = groupBy(
      externalRows,
      (r) => r.deviceId,
      (r) => ({ source: r.source, id: r.id })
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
      external: externalByDevice.get(row.id) ?? [],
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
  protected insertCodes(deviceId: string, codes: CodeIdentity[], startOrder: number, now: string): void {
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
  protected guardDuplicates<T>(codes: CodeIdentity[], excludeDeviceId: string | undefined, write: () => T): T {
    try {
      return this.db.transaction(write);
    } catch (err) {
      if (isDuplicateCodeError(err)) throw duplicateError(this.findBlockingOwner(codes, excludeDeviceId));
      throw err;
    }
  }
}
