import {
  type DecodedMatterFields,
  type Device,
  type Tag,
  parseMatterInput,
} from '@mattervault/shared';
import type Database from 'better-sqlite3';

interface DeviceRow {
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
  stickerImagePath: string | null;
  deviceImagePath: string | null;
  purchaseDate: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export function decodeOnRead(qrPayload: string | null, manualCode: string | null): DecodedMatterFields | null {
  const source = qrPayload || manualCode;
  if (!source) return null;
  try {
    const parsed = parseMatterInput(source);
    if (parsed.primary.kind === 'qr') {
      return {
        kind: 'qr',
        version: parsed.primary.version,
        vendorId: parsed.primary.vendorId,
        productId: parsed.primary.productId,
        commissioningFlow: parsed.primary.commissioningFlow,
        discoveryCapabilities: parsed.primary.discoveryCapabilities,
        discriminator: parsed.primary.discriminator,
        shortDiscriminator: parsed.primary.shortDiscriminator,
        passcode: parsed.primary.passcode,
        serialNumber: parsed.primary.serialNumber,
        payloadCount: parsed.all.length,
      };
    }
    return {
      kind: 'manual',
      shortDiscriminator: parsed.primary.shortDiscriminator,
      passcode: parsed.primary.passcode,
      ...(parsed.primary.vendorId !== undefined ? { vendorId: parsed.primary.vendorId } : {}),
      ...(parsed.primary.productId !== undefined ? { productId: parsed.primary.productId } : {}),
      payloadCount: 1,
    };
  } catch {
    return null;
  }
}

export function hydrateDevices(sqlite: Database.Database, rows: DeviceRow[]): Device[] {
  if (rows.length === 0) return [];
  // MV-09: fetch only the tag links for these devices. Hydrating one device (every
  // create, edit, restore) used to read the whole device_tags table. Large batches fall
  // back to one full scan, which is cheaper than many IN-lists and stays well under
  // SQLite's bound-parameter limit.
  const TAG_IN_LIST_MAX = 500;
  const select = `SELECT dt.device_id AS deviceId, t.id AS id, t.name AS name
       FROM device_tags dt
       JOIN tags t ON t.id = dt.tag_id`;
  const tagRows = (
    rows.length <= TAG_IN_LIST_MAX
      ? sqlite
          .prepare(
            `${select} WHERE dt.device_id IN (${rows.map(() => '?').join(', ')}) ORDER BY t.name ASC`
          )
          .all(...rows.map((r) => r.id))
      : sqlite.prepare(`${select} ORDER BY t.name ASC`).all()
  ) as { deviceId: string; id: string; name: string }[];

  const tagsByDevice = new Map<string, Tag[]>();
  for (const row of tagRows) {
    const arr = tagsByDevice.get(row.deviceId) ?? [];
    arr.push({ id: row.id, name: row.name });
    tagsByDevice.set(row.deviceId, arr);
  }

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    protocol: row.protocol,
    qrPayload: row.qrPayload,
    manualCode: row.manualCode,
    vendorId: row.vendorId,
    productId: row.productId,
    categoryId: row.categoryId,
    roomId: row.roomId,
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
    decoded: decodeOnRead(row.qrPayload, row.manualCode),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt ?? null,
  }));
}

export const DEVICE_SELECT_COLUMNS = `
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
  sticker_image_path AS stickerImagePath,
  device_image_path AS deviceImagePath,
  purchase_date AS purchaseDate,
  created_at AS createdAt,
  updated_at AS updatedAt,
  deleted_at AS deletedAt
`;
