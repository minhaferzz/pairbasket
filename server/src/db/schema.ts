import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const rooms = sqliteTable('rooms', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  floor: text('floor'),
  icon: text('icon'),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  icon: text('icon'),
  color: text('color'),
});

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
});

export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  name: text('name'),
  vendorId: integer('vendor_id'),
  productId: integer('product_id'),
  categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
  roomId: text('room_id').references(() => rooms.id, { onDelete: 'set null' }),
  locationDetail: text('location_detail'),
  manufacturer: text('manufacturer'),
  model: text('model'),
  serialNumber: text('serial_number'),
  status: text('status').notNull().default('active'),
  isFavorite: integer('is_favorite').notNull().default(0),
  notes: text('notes'),
  stickerImagePath: text('sticker_image_path'),
  deviceImagePath: text('device_image_path'),
  purchaseDate: text('purchase_date'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
});

export const pairingCodes = sqliteTable('pairing_codes', {
  id: text('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  protocol: text('protocol').notNull(),
  qrPayload: text('qr_payload'),
  manualCode: text('manual_code').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  /** Copy of the device's deleted_at (kept by a trigger), for the live-code unique indexes. */
  deviceDeletedAt: text('device_deleted_at'),
});

export const deviceTags = sqliteTable(
  'device_tags',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.deviceId, table.tagId] })]
);

export const dclCache = sqliteTable(
  'dcl_cache',
  {
    vendorId: integer('vendor_id').notNull(),
    productId: integer('product_id').notNull(),
    vendorName: text('vendor_name'),
    productName: text('product_name'),
    deviceType: text('device_type'),
    fetchedAt: text('fetched_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.vendorId, table.productId] })]
);

export const backupLogs = sqliteTable('backup_logs', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  filePath: text('file_path'),
  sizeBytes: integer('size_bytes'),
  createdAt: text('created_at').notNull(),
  errorMessage: text('error_message'),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
