import { PairingCodeError } from '../codes.js';
import type { DeviceStatus } from '../schemas.js';
import { VaultError } from './errors.js';
import type { SqlDb } from './sql.js';
import type { VaultStoreOptions } from './storeTypes.js';

export interface DeviceRow {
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
  externalSource: string | null;
  externalId: string | null;
}

export const DEVICE_COLUMNS = `
  d.id, d.name, d.vendor_id AS vendorId, d.product_id AS productId, d.category_id AS categoryId,
  d.area_id AS areaId, d.location_detail AS locationDetail, d.manufacturer, d.model,
  d.serial_number AS serialNumber, d.status, d.is_favorite AS isFavorite, d.notes,
  d.sticker_image_path AS stickerImagePath, d.device_image_path AS deviceImagePath,
  d.purchase_date AS purchaseDate, d.created_at AS createdAt, d.updated_at AS updatedAt,
  d.deleted_at AS deletedAt, d.external_source AS externalSource, d.external_id AS externalId`;

/** Above this many ids, one full scan beats a long IN list (and stays under SQLite's parameter limit). */
export const IN_LIST_MAX = 500;

export const trimOrNull = (value: string | null | undefined) => value?.trim() || null;
export const lower = (value: string) => value.trim().toLowerCase();

/**
 * The ground every part of the vault stands on: its database, its ids and its clock. The
 * vault's rules are in the classes built on this, one file per area; VaultStore (store.ts)
 * is the last of them.
 */
export abstract class VaultStoreBase {
  protected readonly newId: () => string;
  protected readonly now: () => string;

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
  protected after(previous: string): string {
    const now = this.now();
    return now > previous ? now : new Date(Date.parse(previous) + 1).toISOString();
  }
}

/** Runs a parse, turning PairingCodeError into the vault's INVALID_PAIRING_CODE. */
export function parseCodes<T>(parse: () => T): T {
  try {
    return parse();
  } catch (err) {
    if (err instanceof PairingCodeError) {
      throw new VaultError('INVALID_PAIRING_CODE', err.message, err.protocol ? { protocol: err.protocol } : undefined);
    }
    throw err;
  }
}

export function groupBy<R, V>(rows: R[], key: (row: R) => string, value: (row: R) => V): Map<string, V[]> {
  const map = new Map<string, V[]>();
  for (const row of rows) {
    const list = map.get(key(row));
    if (list) list.push(value(row));
    else map.set(key(row), [value(row)]);
  }
  return map;
}
