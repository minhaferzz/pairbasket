import type { SqlDb } from './sql.js';

/**
 * The vault's tables as the server's migrations leave them (version 5), for a vault that
 * starts fresh on the phone. The server builds the same tables through its own numbered
 * migrations in `server/src/db/migrations.ts`; keep the two in step.
 */
export const VAULT_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS areas (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    floor TEXT,
    icon TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT
  );

  CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    name TEXT,
    vendor_id INTEGER,
    product_id INTEGER,
    category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
    area_id TEXT REFERENCES areas(id) ON DELETE SET NULL,
    location_detail TEXT,
    manufacturer TEXT,
    model TEXT,
    serial_number TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    is_favorite INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    sticker_image_path TEXT,
    device_image_path TEXT,
    purchase_date TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_devices_updated_at ON devices(updated_at);
  CREATE INDEX IF NOT EXISTS idx_devices_deleted_at ON devices(deleted_at);
  CREATE INDEX IF NOT EXISTS idx_devices_area_id ON devices(area_id);

  CREATE TABLE IF NOT EXISTS pairing_codes (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    protocol TEXT NOT NULL,
    qr_payload TEXT,
    manual_code TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    device_deleted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_pairing_codes_device ON pairing_codes(device_id, sort_order);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_pairing_codes_live_qr
    ON pairing_codes(protocol, qr_payload)
    WHERE device_deleted_at IS NULL AND qr_payload IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_pairing_codes_live_manual
    ON pairing_codes(protocol, manual_code)
    WHERE device_deleted_at IS NULL AND protocol <> 'homekit';

  CREATE TRIGGER IF NOT EXISTS trg_pairing_codes_follow_device_delete
    AFTER UPDATE OF deleted_at ON devices
    BEGIN
      UPDATE pairing_codes SET device_deleted_at = NEW.deleted_at WHERE device_id = NEW.id;
    END;

  CREATE TABLE IF NOT EXISTS device_tags (
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (device_id, tag_id)
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

/**
 * A device's id in another system: the \`id\` a script sends to \`POST /api/v1/import/devices\`,
 * kept apart from PairBasket's own id, and the system it came from (\`source\`, '' for none).
 * Added to an existing vault: version 8 on the server, 4 on the phone. The server also makes
 * the pair unique (\`EXTERNAL_IDS_UNIQUE_SQL\`); the phone doesn't, since sync may briefly
 * pass an id from one device to another, and the store checks before it sets one.
 */
export const EXTERNAL_IDS_SQL = `
  ALTER TABLE devices ADD COLUMN external_source TEXT;
  ALTER TABLE devices ADD COLUMN external_id TEXT;
  CREATE INDEX IF NOT EXISTS idx_devices_external ON devices(external_source, external_id);
`;

export const EXTERNAL_IDS_UNIQUE_SQL = `
  CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_external_unique
    ON devices(external_source, external_id)
    WHERE external_id IS NOT NULL;
`;

/** A whole new vault as it is now, for tests: the tables, then every change since. */
export const CURRENT_VAULT_SCHEMA_SQL = VAULT_SCHEMA_SQL + EXTERNAL_IDS_SQL + EXTERNAL_IDS_UNIQUE_SQL;

/** The categories a new vault starts with, on the server and the phone alike. */
export const DEFAULT_CATEGORIES = [
  { id: 'cat_lighting', name: 'Lighting', icon: 'lightbulb', color: '#f59e0b' },
  { id: 'cat_plugs', name: 'Plugs', icon: 'plug', color: '#3b82f6' },
  { id: 'cat_switches', name: 'Switches', icon: 'toggle-right', color: '#8b5cf6' },
  { id: 'cat_sensors', name: 'Sensors', icon: 'radar', color: '#10b981' },
  { id: 'cat_locks', name: 'Locks', icon: 'lock', color: '#ef4444' },
  { id: 'cat_climate', name: 'Climate', icon: 'thermometer', color: '#06b6d4' },
  { id: 'cat_bridges', name: 'Bridges & Hubs', icon: 'router', color: '#6366f1' },
  { id: 'cat_appliances', name: 'Appliances', icon: 'refrigerator', color: '#ec4899' },
  { id: 'cat_other', name: 'Other', icon: 'cpu', color: '#64748b' },
] as const;

/** Adds the default categories to a vault that has none. */
export function seedDefaultCategories(db: SqlDb): void {
  const row = db.get<{ count: number }>('SELECT COUNT(*) AS count FROM categories');
  if ((row?.count ?? 0) > 0) return;
  db.transaction(() => {
    for (const c of DEFAULT_CATEGORIES) {
      db.run('INSERT INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)', c.id, c.name, c.icon, c.color);
    }
  });
}
