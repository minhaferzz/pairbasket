import {
  ImportBundleSchema,
  PairingCodeError,
  parsePairingInput,
  upgradeExportBundle,
  type Category,
  type ExportBundle,
  type ParsedPairingCode,
  type Area,
  type Tag,
} from '@mattervault/shared';
import type Database from 'better-sqlite3';
import { newId } from '../utils/id.js';
import { assertDistinct, findBlockingOwner, insertCodes, matterIdentity, type CodeIdentity } from './codes.js';

export function buildExportBundle(sqlite: Database.Database, appVersion: string): ExportBundle {
  const areaRows = sqlite
    .prepare('SELECT id, name, floor, icon, sort_order AS sortOrder FROM areas ORDER BY sort_order ASC, name ASC')
    .all() as Area[];

  const categoryRows = sqlite
    .prepare('SELECT id, name, icon, color FROM categories ORDER BY name ASC')
    .all() as Category[];

  const tagRows = sqlite
    .prepare('SELECT id, name FROM tags ORDER BY name ASC')
    .all() as Tag[];

  const deviceTagRows = sqlite
    .prepare(
      `SELECT dt.device_id AS deviceId, t.name AS tagName
       FROM device_tags dt
       JOIN tags t ON t.id = dt.tag_id
       ORDER BY t.name ASC`
    )
    .all() as { deviceId: string; tagName: string }[];

  const tagsByDevice = new Map<string, string[]>();
  for (const row of deviceTagRows) {
    const list = tagsByDevice.get(row.deviceId) ?? [];
    list.push(row.tagName);
    tagsByDevice.set(row.deviceId, list);
  }

  const deviceRows = sqlite
    .prepare(
      `SELECT
        id,
        name,
        vendor_id AS vendorId,
        product_id AS productId,
        category_id AS categoryId,
        area_id AS areaId,
        location_detail AS locationDetail,
        manufacturer,
        model,
        serial_number AS serialNumber,
        status,
        is_favorite AS isFavorite,
        notes,
        purchase_date AS purchaseDate,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM devices
      WHERE deleted_at IS NULL
      ORDER BY created_at ASC`
    )
    .all() as Array<{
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
    status: 'active' | 'storage' | 'retired';
    isFavorite: number;
    notes: string | null;
    purchaseDate: string | null;
    createdAt: string;
    updatedAt: string;
  }>;

  const codesByDevice = new Map<string, CodeIdentity[]>();
  for (const row of sqlite
    .prepare(
      `SELECT c.device_id AS deviceId, c.protocol, c.qr_payload AS qrPayload, c.manual_code AS manualCode
       FROM pairing_codes c JOIN devices d ON d.id = c.device_id
       WHERE d.deleted_at IS NULL
       ORDER BY c.device_id, c.sort_order, c.created_at, c.id`
    )
    .all() as (CodeIdentity & { deviceId: string })[]) {
    const list = codesByDevice.get(row.deviceId) ?? [];
    list.push({ protocol: row.protocol, qrPayload: row.qrPayload, manualCode: row.manualCode });
    codesByDevice.set(row.deviceId, list);
  }

  return {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    appVersion,
    areas: areaRows,
    categories: categoryRows,
    tags: tagRows,
    devices: deviceRows.map((d) => ({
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

export function importVaultBundle(
  sqlite: Database.Database,
  rawBundle: unknown,
  options: { dryRun: boolean; strategy: 'skip' | 'overwrite' }
): ImportSummary {
  // Version 1 files (one Matter code per device) are upgraded on the way in.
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

  const existingAreas = new Map(
    (sqlite.prepare('SELECT id, name FROM areas').all() as { id: string; name: string }[]).map((r) => [
      r.id,
      r.name,
    ])
  );
  const existingCategories = new Map(
    (sqlite.prepare('SELECT id, name FROM categories').all() as { id: string; name: string }[]).map(
      (c) => [c.id, c.name]
    )
  );

  // The device this file entry refers to: the same id, else a device holding one of its
  // codes. A live match wins over one in Trash.
  const findByIdStmt = sqlite.prepare('SELECT id, deleted_at AS deletedAt FROM devices WHERE id = ?');
  const findByCodeStmt = sqlite.prepare(
    `SELECT d.id, d.deleted_at AS deletedAt
     FROM pairing_codes c JOIN devices d ON d.id = c.device_id
     WHERE c.protocol = ?
       AND ((c.qr_payload IS NOT NULL AND c.qr_payload = ?) OR (c.protocol <> 'homekit' AND c.manual_code = ?))
     ORDER BY d.deleted_at IS NOT NULL
     LIMIT 1`
  );
  const findExisting = (id: string, codes: ParsedPairingCode[]) => {
    const byId = findByIdStmt.get(id) as { id: string; deletedAt: string | null } | undefined;
    if (byId) return byId;
    for (const code of codes) {
      const byCode = findByCodeStmt.get(code.protocol, code.qrPayload, code.manualCode) as
        | { id: string; deletedAt: string | null }
        | undefined;
      if (byCode) return byCode;
    }
    return undefined;
  };

  const runImport = () => {
    const insertArea = sqlite.prepare(
      'INSERT OR IGNORE INTO areas (id, name, floor, icon, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
    const insertCat = sqlite.prepare(
      'INSERT OR IGNORE INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)'
    );

    // MV-05: a file from another MatterVault instance has its own ids for "Kitchen" or
    // "Lighting". Match by id first, then by name (case-insensitive, like the area and
    // category APIs), and only create what is genuinely new. `areaIdMap` translates the
    // file's ids into this vault's ids for the devices below.
    const areaIdMap = new Map<string, string>();
    const areaIdByName = new Map([...existingAreas].map(([id, n]) => [n.trim().toLowerCase(), id]));
    for (const r of bundle.areas) {
      if (existingAreas.has(r.id)) {
        areaIdMap.set(r.id, r.id);
        continue;
      }
      const sameName = areaIdByName.get(r.name.trim().toLowerCase());
      if (sameName) {
        areaIdMap.set(r.id, sameName);
        continue;
      }
      summary.areasCreated++;
      if (!options.dryRun) {
        insertArea.run(r.id, r.name, r.floor ?? null, r.icon ?? null, r.sortOrder ?? 0);
      }
      existingAreas.set(r.id, r.name);
      areaIdByName.set(r.name.trim().toLowerCase(), r.id);
      areaIdMap.set(r.id, r.id);
    }

    const categoryIdMap = new Map<string, string>();
    const categoryIdByName = new Map(
      [...existingCategories].map(([id, n]) => [n.trim().toLowerCase(), id])
    );
    for (const c of bundle.categories) {
      if (existingCategories.has(c.id)) {
        categoryIdMap.set(c.id, c.id);
        continue;
      }
      const sameName = categoryIdByName.get(c.name.trim().toLowerCase());
      if (sameName) {
        categoryIdMap.set(c.id, sameName);
        continue;
      }
      summary.categoriesCreated++;
      if (!options.dryRun) {
        insertCat.run(c.id, c.name, c.icon ?? null, c.color ?? null);
      }
      existingCategories.set(c.id, c.name);
      categoryIdByName.set(c.name.trim().toLowerCase(), c.id);
      categoryIdMap.set(c.id, c.id);
    }

    const insertDevice = sqlite.prepare(
      `INSERT INTO devices (
        id, name, vendor_id, product_id,
        category_id, area_id, location_detail, manufacturer, model, serial_number,
        status, is_favorite, notes, purchase_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const deleteCodes = sqlite.prepare('DELETE FROM pairing_codes WHERE device_id = ?');

    const updateDevice = sqlite.prepare(
      `UPDATE devices SET
        name = ?, vendor_id = ?, product_id = ?,
        category_id = ?, area_id = ?, location_detail = ?, manufacturer = ?, model = ?,
        serial_number = ?, status = ?, is_favorite = ?, notes = ?, purchase_date = ?, updated_at = ?,
        deleted_at = NULL
      WHERE id = ?`
    );

    const findTag = sqlite.prepare('SELECT id FROM tags WHERE LOWER(name) = LOWER(?)');
    const insertTag = sqlite.prepare('INSERT INTO tags (id, name) VALUES (?, ?)');
    const clearDeviceTags = sqlite.prepare('DELETE FROM device_tags WHERE device_id = ?');
    const linkDeviceTag = sqlite.prepare(
      'INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)'
    );

    for (const item of bundle.devices) {
      // Re-parse every code: it normalizes formatting and drops anything unreadable.
      let codes: ParsedPairingCode[];
      try {
        codes = item.codes.map((c) => parsePairingInput(c.qrPayload ?? c.manualCode, c.protocol));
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
      const vendorId = item.vendorId ?? identity.vendorId;
      const productId = item.productId ?? identity.productId;
      const serialNumber = item.serialNumber ?? identity.serialNumber;

      const existing = findExisting(item.id, codes);
      const areaId = item.areaId
        ? (areaIdMap.get(item.areaId) ?? (existingAreas.has(item.areaId) ? item.areaId : null))
        : null;
      const categoryId = item.categoryId
        ? (categoryIdMap.get(item.categoryId) ??
          (existingCategories.has(item.categoryId) ? item.categoryId : null))
        : null;

      // The file's device would collide with a different live device: for example a
      // backup row whose id matches device A while its code now belongs to device B.
      // Importing it would duplicate a pairing code, so it is left out.
      if (findBlockingOwner(sqlite, codes, existing?.id ?? item.id)) {
        summary.skipped++;
        continue;
      }

      if (existing) {
        // A match that is only in Trash is not "existing" from the user's point of view:
        // importing a file that contains the device brings it back, under either strategy.
        const fromTrash = existing.deletedAt !== null;
        if (options.strategy === 'skip' && !fromTrash) {
          summary.skipped++;
          continue;
        }
        if (fromTrash) summary.restored++;
        else summary.updated++;
        if (!options.dryRun) {
          const now = new Date().toISOString();
          // Old codes go first: reviving a device from Trash makes its codes live, and a
          // stale one could collide with another device and abort the whole import.
          deleteCodes.run(existing.id);
          updateDevice.run(
            item.name ?? null,
            vendorId,
            productId,
            categoryId,
            areaId,
            item.locationDetail ?? null,
            item.manufacturer ?? null,
            item.model ?? null,
            serialNumber,
            item.status ?? 'active',
            item.isFavorite ? 1 : 0,
            item.notes ?? null,
            item.purchaseDate ?? null,
            now,
            existing.id
          );
          insertCodes(sqlite, existing.id, codes, { now });
          clearDeviceTags.run(existing.id);
          for (const tagName of item.tags ?? []) {
            let tagRow = findTag.get(tagName) as { id: string } | undefined;
            if (!tagRow) {
              const tid = newId();
              insertTag.run(tid, tagName);
              tagRow = { id: tid };
            }
            linkDeviceTag.run(existing.id, tagRow.id);
          }
        }
      } else {
        summary.added++;
        if (!options.dryRun) {
          const deviceId = item.id || newId();
          const now = new Date().toISOString();
          insertDevice.run(
            deviceId,
            item.name ?? null,
            vendorId,
            productId,
            categoryId,
            areaId,
            item.locationDetail ?? null,
            item.manufacturer ?? null,
            item.model ?? null,
            serialNumber,
            item.status ?? 'active',
            item.isFavorite ? 1 : 0,
            item.notes ?? null,
            item.purchaseDate ?? null,
            item.createdAt || now,
            // Arrival time, not the file's: a device imported today must show up in
            // ?updatedSince= delta sync even if it was last edited months ago elsewhere.
            now
          );
          insertCodes(sqlite, deviceId, codes, { now });
          for (const tagName of item.tags ?? []) {
            let tagRow = findTag.get(tagName) as { id: string } | undefined;
            if (!tagRow) {
              const tid = newId();
              insertTag.run(tid, tagName);
              tagRow = { id: tid };
            }
            linkDeviceTag.run(deviceId, tagRow.id);
          }
        }
      }
    }
  };

  if (options.dryRun) {
    runImport();
  } else {
    sqlite.transaction(runImport)();
  }

  return summary;
}
