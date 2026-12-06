import { DEVICE_EXTERNAL_IDS_SYNC_SQL } from './schema.js';
import type { SqlDb } from './sql.js';

/**
 * Sync bookkeeping for a vault that clients sync with (the server). Every write to a device,
 * area, category or tag takes the next number from one counter, so a client can ask for
 * "everything after N" and nothing is ordered by anyone's clock.
 *
 *  - `seq` on each synced table, set by triggers. A change to a device's codes or tags gives
 *    the device a new seq, since its codes and tag ids travel with it as one record.
 *  - `sync_tombstones`: one row per deleted (or purged) record, so clients drop it too.
 *  - `sync_ops`: each client's operations already handled, so a retried push is answered
 *    with the first result instead of being applied twice.
 *
 * The phone's own vault doesn't have these; it tracks its unsent changes itself.
 */
export const SYNC_KINDS = [
  { kind: 'device', table: 'devices' },
  { kind: 'area', table: 'areas' },
  { kind: 'category', table: 'categories' },
  { kind: 'tag', table: 'tags' },
] as const;

export type SyncKind = (typeof SYNC_KINDS)[number]['kind'];

const NEXT = `UPDATE sync_counter SET value = value + 1 WHERE id = 1`;
const CURRENT = `(SELECT value FROM sync_counter WHERE id = 1)`;

/** Tables and columns, before the existing rows get their seq. */
export const SYNC_TABLES_SQL = `
  CREATE TABLE sync_counter (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    value INTEGER NOT NULL
  );
  INSERT INTO sync_counter (id, value) VALUES (1, 0);

  ${SYNC_KINDS.map(
    ({ table }) => `
  ALTER TABLE ${table} ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX idx_${table}_seq ON ${table}(seq);`
  ).join('')}

  CREATE TABLE sync_tombstones (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (kind, id)
  );
  CREATE INDEX idx_sync_tombstones_seq ON sync_tombstones(seq);

  CREATE TABLE sync_ops (
    client_id TEXT NOT NULL,
    op_id TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (client_id, op_id)
  );
  CREATE INDEX idx_sync_ops_created_at ON sync_ops(created_at);
`;

/**
 * The triggers that keep seq and tombstones current. Created after the existing rows are
 * numbered. An update's own seq change doesn't fire it again (the WHEN guard, and SQLite's
 * default of no recursive triggers).
 */
export const SYNC_TRIGGERS_SQL = `
  ${SYNC_KINDS.map(
    ({ kind, table }) => `
  CREATE TRIGGER trg_${table}_seq_insert AFTER INSERT ON ${table}
  BEGIN
    ${NEXT};
    UPDATE ${table} SET seq = ${CURRENT} WHERE id = NEW.id;
    DELETE FROM sync_tombstones WHERE kind = '${kind}' AND id = NEW.id;
  END;

  CREATE TRIGGER trg_${table}_seq_update AFTER UPDATE ON ${table} WHEN NEW.seq = OLD.seq
  BEGIN
    ${NEXT};
    UPDATE ${table} SET seq = ${CURRENT} WHERE id = NEW.id;
  END;

  CREATE TRIGGER trg_${table}_tombstone AFTER DELETE ON ${table}
  BEGIN
    ${NEXT};
    INSERT OR REPLACE INTO sync_tombstones (kind, id, seq, deleted_at)
      VALUES ('${kind}', OLD.id, ${CURRENT}, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
  END;`
  ).join('')}

  CREATE TRIGGER trg_pairing_codes_bump_insert AFTER INSERT ON pairing_codes
  BEGIN
    ${NEXT};
    UPDATE devices SET seq = ${CURRENT} WHERE id = NEW.device_id;
  END;
  CREATE TRIGGER trg_pairing_codes_bump_update AFTER UPDATE OF protocol, qr_payload, manual_code, sort_order ON pairing_codes
  BEGIN
    ${NEXT};
    UPDATE devices SET seq = ${CURRENT} WHERE id = NEW.device_id;
  END;
  CREATE TRIGGER trg_pairing_codes_bump_delete AFTER DELETE ON pairing_codes
  BEGIN
    ${NEXT};
    UPDATE devices SET seq = ${CURRENT} WHERE id = OLD.device_id;
  END;

  CREATE TRIGGER trg_device_tags_bump_insert AFTER INSERT ON device_tags
  BEGIN
    ${NEXT};
    UPDATE devices SET seq = ${CURRENT} WHERE id = NEW.device_id;
  END;
  CREATE TRIGGER trg_device_tags_bump_delete AFTER DELETE ON device_tags
  BEGIN
    ${NEXT};
    UPDATE devices SET seq = ${CURRENT} WHERE id = OLD.device_id;
  END;
`;

/**
 * Adds sync to an existing vault: the tables, a seq for every existing row (oldest change
 * first), then the triggers. Run once, inside the caller's migration transaction.
 */
export function addSyncSchema(db: SqlDb, exec: (sql: string) => void): void {
  exec(SYNC_TABLES_SQL);
  let seq = 0;
  // Devices by last change; then the lists, which have no timestamps of their own.
  const order: Record<string, string> = {
    devices: 'updated_at, id',
    areas: 'sort_order, name, id',
    categories: 'name, id',
    tags: 'name, id',
  };
  for (const { table } of SYNC_KINDS) {
    for (const { id } of db.all<{ id: string }>(`SELECT id FROM ${table} ORDER BY ${order[table]}`)) {
      db.run(`UPDATE ${table} SET seq = ? WHERE id = ?`, ++seq, id);
    }
  }
  db.run('UPDATE sync_counter SET value = ? WHERE id = 1', seq);
  exec(SYNC_TRIGGERS_SQL);
  // A vault made after external ids got their own table (tests); the server adds these in the
  // migration that makes the table.
  if (db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'device_external_ids'")) {
    exec(DEVICE_EXTERNAL_IDS_SYNC_SQL);
  }
}
