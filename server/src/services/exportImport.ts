import {
  ExportBundleSchema,
  type Category,
  type ExportBundle,
  type Room,
  type Tag,
  parseMatterInput,
} from '@mattervault/shared';
import type Database from 'better-sqlite3';
import { newId } from '../utils/id.js';

export function buildExportBundle(sqlite: Database.Database, appVersion: string): ExportBundle {
  const roomRows = sqlite
    .prepare('SELECT id, name, floor, icon, sort_order AS sortOrder FROM rooms ORDER BY sort_order ASC, name ASC')
    .all() as Room[];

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
        protocol,
        qr_payload AS qrPayload,
        manual_code AS manualCode,
        vendor_id AS vendorId,
        product_id AS productId,
        category_id AS categoryId,
        room_id AS roomId,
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
    protocol: 'matter';
    qrPayload: string | null;
    manualCode: string | null;
    vendorId: number | null;
    productId: number | null;
    categoryId: string | null;
    roomId: string | null;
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

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    appVersion,
    rooms: roomRows,
    categories: categoryRows,
    tags: tagRows,
    devices: deviceRows.map((d) => ({
      id: d.id,
      name: d.name,
      protocol: d.protocol,
      qrPayload: d.qrPayload,
      manualCode: d.manualCode,
      vendorId: d.vendorId,
      productId: d.productId,
      categoryId: d.categoryId,
      roomId: d.roomId,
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
  roomsCreated: number;
  categoriesCreated: number;
}

export function importVaultBundle(
  sqlite: Database.Database,
  rawBundle: unknown,
  options: { dryRun: boolean; strategy: 'skip' | 'overwrite' }
): ImportSummary {
  const bundle = ExportBundleSchema.parse(rawBundle);

  const summary: ImportSummary = {
    dryRun: options.dryRun,
    strategy: options.strategy,
    totalInFile: bundle.devices.length,
    added: 0,
    updated: 0,
    skipped: 0,
    restored: 0,
    invalid: 0,
    roomsCreated: 0,
    categoriesCreated: 0,
  };

  const existingRooms = new Map(
    (sqlite.prepare('SELECT id, name FROM rooms').all() as { id: string; name: string }[]).map((r) => [
      r.id,
      r.name,
    ])
  );
  const existingCategories = new Map(
    (sqlite.prepare('SELECT id, name FROM categories').all() as { id: string; name: string }[]).map(
      (c) => [c.id, c.name]
    )
  );

  const findDupStmt = sqlite.prepare(
    `SELECT id, deleted_at AS deletedAt FROM devices
     WHERE (qr_payload IS NOT NULL AND qr_payload = ?)
        OR (manual_code IS NOT NULL AND manual_code = ?)
        OR id = ?
     -- The same device (id match) wins over a different device that merely shares a code;
     -- then prefer a live match over a trashed one.
     ORDER BY id = ? DESC, deleted_at IS NOT NULL
     LIMIT 1`
  );

  // A live device other than `selfId` already holding either code. Used before every
  // write, because the unique live-code indexes (MV-15) would otherwise abort the whole
  // import transaction on one conflicting row.
  const findOtherLiveStmt = sqlite.prepare(
    `SELECT id FROM devices
     WHERE deleted_at IS NULL AND id <> ?
       AND ((qr_payload IS NOT NULL AND qr_payload = ?)
         OR (manual_code IS NOT NULL AND manual_code = ?))
     LIMIT 1`
  );

  const runImport = () => {
    const insertRoom = sqlite.prepare(
      'INSERT OR IGNORE INTO rooms (id, name, floor, icon, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
    const insertCat = sqlite.prepare(
      'INSERT OR IGNORE INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)'
    );

    // MV-05: a file from another MatterVault instance has its own ids for "Kitchen" or
    // "Lighting". Match by id first, then by name (case-insensitive, like the room and
    // category APIs), and only create what is genuinely new. `roomIdMap` translates the
    // file's ids into this vault's ids for the devices below.
    const roomIdMap = new Map<string, string>();
    const roomIdByName = new Map([...existingRooms].map(([id, n]) => [n.trim().toLowerCase(), id]));
    for (const r of bundle.rooms) {
      if (existingRooms.has(r.id)) {
        roomIdMap.set(r.id, r.id);
        continue;
      }
      const sameName = roomIdByName.get(r.name.trim().toLowerCase());
      if (sameName) {
        roomIdMap.set(r.id, sameName);
        continue;
      }
      summary.roomsCreated++;
      if (!options.dryRun) {
        insertRoom.run(r.id, r.name, r.floor ?? null, r.icon ?? null, r.sortOrder ?? 0);
      }
      existingRooms.set(r.id, r.name);
      roomIdByName.set(r.name.trim().toLowerCase(), r.id);
      roomIdMap.set(r.id, r.id);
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
        id, name, protocol, qr_payload, manual_code, vendor_id, product_id,
        category_id, room_id, location_detail, manufacturer, model, serial_number,
        status, is_favorite, notes, purchase_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const updateDevice = sqlite.prepare(
      `UPDATE devices SET
        name = ?, qr_payload = ?, manual_code = ?, vendor_id = ?, product_id = ?,
        category_id = ?, room_id = ?, location_detail = ?, manufacturer = ?, model = ?,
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
      if (!item.qrPayload && !item.manualCode) {
        summary.invalid++;
        continue;
      }

      // Normalize/re-derive vendorId/productId if needed
      let vendorId = item.vendorId ?? null;
      let productId = item.productId ?? null;
      let qrPayload = item.qrPayload ?? null;
      let manualCode = item.manualCode ?? null;
      let serialNumber = item.serialNumber ?? null;

      try {
        const parsed = parseMatterInput(qrPayload ?? manualCode!);
        if (parsed.primary.kind === 'qr') {
          qrPayload = qrPayload ?? parsed.primary.qrPayload;
          manualCode = manualCode ?? parsed.primary.manualCode;
          vendorId = vendorId ?? parsed.primary.vendorId;
          productId = productId ?? parsed.primary.productId;
          serialNumber = serialNumber ?? parsed.primary.serialNumber ?? null;
        } else {
          manualCode = parsed.primary.manualCode;
          vendorId = vendorId ?? parsed.primary.vendorId ?? null;
          productId = productId ?? parsed.primary.productId ?? null;
        }
      } catch {
        summary.invalid++;
        continue;
      }

      const existing = findDupStmt.get(qrPayload, manualCode, item.id, item.id) as
        | { id: string; deletedAt: string | null }
        | undefined;
      const roomId = item.roomId
        ? (roomIdMap.get(item.roomId) ?? (existingRooms.has(item.roomId) ? item.roomId : null))
        : null;
      const categoryId = item.categoryId
        ? (categoryIdMap.get(item.categoryId) ??
          (existingCategories.has(item.categoryId) ? item.categoryId : null))
        : null;

      // The file's device would collide with a different live device: for example a
      // backup row whose id matches device A while its code now belongs to device B.
      // Importing it would duplicate a pairing code, so it is left out.
      if (findOtherLiveStmt.get(existing?.id ?? item.id ?? '', qrPayload, manualCode)) {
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
          updateDevice.run(
            item.name ?? null,
            qrPayload,
            manualCode,
            vendorId,
            productId,
            categoryId,
            roomId,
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
            item.protocol ?? 'matter',
            qrPayload,
            manualCode,
            vendorId,
            productId,
            categoryId,
            roomId,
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
