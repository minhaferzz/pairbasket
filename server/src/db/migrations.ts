import fs from 'node:fs';
import path from 'node:path';
import {
  DEVICE_EXTERNAL_IDS_SQL,
  DEVICE_EXTERNAL_IDS_SYNC_SQL,
  DEVICE_EXTERNAL_IDS_UNIQUE_SQL,
  addSyncSchema,
  betterSqliteDb,
  parseMatterInput,
} from '@pairbasket/shared';
import type Database from 'better-sqlite3';
import { withoutSecretsForBackup } from '../services/backup.js';
import { newId } from '../utils/id.js';

/**
 * Numbered, forward-only schema migrations tracked in SQLite's `PRAGMA user_version`.
 *
 * Rules for adding one:
 *  - Append to MIGRATIONS with the next version number. Never edit or reorder a shipped
 *    migration: databases in the wild have already run it.
 *  - Each migration runs inside its own transaction together with the `user_version`
 *    bump, so a failure leaves the database exactly at the previous version.
 *  - Migrations must be plain SQL that SQLite can run transactionally (no VACUUM).
 */
export interface Migration {
  version: number;
  name: string;
  up: (sqlite: Database.Database) => void;
}

export const MIGRATIONS: Migration[] = [
  {
    // The schema as it shipped before migrations existed. Every statement is
    // IF NOT EXISTS, so it is a no-op on pre-migration databases (user_version 0
    // with tables already present) and builds the schema on a fresh one.
    version: 1,
    name: 'baseline',
    up: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS rooms (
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
          protocol TEXT NOT NULL DEFAULT 'matter',
          qr_payload TEXT,
          manual_code TEXT,
          vendor_id INTEGER,
          product_id INTEGER,
          category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
          room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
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
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_devices_qr_payload ON devices(qr_payload);
        CREATE INDEX IF NOT EXISTS idx_devices_manual_code ON devices(manual_code);
        CREATE INDEX IF NOT EXISTS idx_devices_room_id ON devices(room_id);
        CREATE INDEX IF NOT EXISTS idx_devices_updated_at ON devices(updated_at);

        CREATE TABLE IF NOT EXISTS device_tags (
          device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
          PRIMARY KEY (device_id, tag_id)
        );

        CREATE TABLE IF NOT EXISTS dcl_cache (
          vendor_id INTEGER NOT NULL,
          product_id INTEGER NOT NULL,
          vendor_name TEXT,
          product_name TEXT,
          device_type TEXT,
          fetched_at TEXT NOT NULL,
          PRIMARY KEY (vendor_id, product_id)
        );

        CREATE TABLE IF NOT EXISTS backup_logs (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          file_path TEXT,
          size_bytes INTEGER,
          created_at TEXT NOT NULL,
          error_message TEXT
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
    },
  },
  {
    // Soft delete. A deleted device keeps its row (and photos) with a
    // `deleted_at` timestamp so it can be restored from Trash, and so delta-sync
    // clients can learn about the deletion. Rows are purged after the retention window.
    version: 2,
    name: 'device_soft_delete',
    up: (sqlite) => {
      sqlite.exec(`
        ALTER TABLE devices ADD COLUMN deleted_at TEXT;
        CREATE INDEX IF NOT EXISTS idx_devices_deleted_at ON devices(deleted_at);
      `);
    },
  },
  {
    // Make "one live device per pairing code" a database guarantee instead of a
    // check-then-insert. The indexes are partial on `deleted_at IS NULL` because a device
    // in Trash and its re-added replacement legitimately share a code.
    //
    // Vaults created before this check existed (or filled by import, which bypassed it)
    // may already hold live duplicates, and the index cannot be built over them. Each
    // duplicate group keeps its most recently edited device (favorites first); the rest
    // move to Trash, where they stay restorable for the retention window — and the
    // pre-migration snapshot still has them exactly as they were.
    version: 3,
    name: 'unique_live_pairing_codes',
    up: (sqlite) => {
      const now = new Date().toISOString();
      const trashDuplicates = (column: 'qr_payload' | 'manual_code'): number =>
        sqlite
          .prepare(
            `UPDATE devices SET deleted_at = ?, updated_at = ?
             WHERE id IN (
               SELECT id FROM (
                 SELECT id, ROW_NUMBER() OVER (
                   PARTITION BY ${column}
                   ORDER BY is_favorite DESC, updated_at DESC, created_at ASC, id ASC
                 ) AS rank
                 FROM devices
                 WHERE deleted_at IS NULL AND ${column} IS NOT NULL
               ) WHERE rank > 1
             )`
          )
          .run(now, now).changes;
      // QR first: a QR match is the stronger identity. Then manual codes, which also
      // catches a manual-only entry that duplicates a scanned QR device.
      const moved = trashDuplicates('qr_payload') + trashDuplicates('manual_code');
      if (moved > 0) {
        console.warn(
          `[PairBasket] Found ${moved} device(s) duplicating another device's pairing code. ` +
            'Kept the most recently edited copy of each and moved the others to Settings → Trash.'
        );
      }

      sqlite.exec(`
        CREATE UNIQUE INDEX idx_devices_live_qr_payload
          ON devices(qr_payload) WHERE deleted_at IS NULL AND qr_payload IS NOT NULL;
        CREATE UNIQUE INDEX idx_devices_live_manual_code
          ON devices(manual_code) WHERE deleted_at IS NULL AND manual_code IS NOT NULL;
      `);
    },
  },
  {
    // Multi-protocol codes: a device can hold several pairing codes (Matter, HomeKit,
    // Z-Wave), so codes move out of `devices` into their own table. Every existing
    // device's Matter code becomes its first row there.
    //
    // "One live device per code" carries over. A partial index can only see its
    // own table, so each code keeps a copy of its device's `deleted_at`, kept current by
    // a trigger. HomeKit setup codes are only unique per QR payload, since some devices
    // ship with the same default code.
    version: 4,
    name: 'pairing_codes',
    up: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE pairing_codes (
          id TEXT PRIMARY KEY,
          device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          protocol TEXT NOT NULL,
          qr_payload TEXT,
          manual_code TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          device_deleted_at TEXT
        );
        CREATE INDEX idx_pairing_codes_device ON pairing_codes(device_id, sort_order);
      `);

      const rows = sqlite
        .prepare(
          `SELECT id, qr_payload AS qrPayload, manual_code AS manualCode, created_at AS createdAt,
                  deleted_at AS deletedAt
           FROM devices WHERE qr_payload IS NOT NULL OR manual_code IS NOT NULL`
        )
        .all() as {
        id: string;
        qrPayload: string | null;
        manualCode: string | null;
        createdAt: string;
        deletedAt: string | null;
      }[];
      const insert = sqlite.prepare(
        `INSERT INTO pairing_codes (id, device_id, protocol, qr_payload, manual_code, sort_order, created_at, device_deleted_at)
         VALUES (?, ?, 'matter', ?, ?, 0, ?, ?)`
      );
      for (const row of rows) {
        let manualCode = row.manualCode;
        if (!manualCode && row.qrPayload) {
          try {
            manualCode = parseMatterInput(row.qrPayload).primary.manualCode;
          } catch {
            // Unreadable, but kept rather than lost: it still shows, and still exports.
            manualCode = row.qrPayload;
          }
        }
        insert.run(newId(), row.id, row.qrPayload, manualCode, row.createdAt, row.deletedAt);
      }

      sqlite.exec(`
        CREATE UNIQUE INDEX idx_pairing_codes_live_qr
          ON pairing_codes(protocol, qr_payload)
          WHERE device_deleted_at IS NULL AND qr_payload IS NOT NULL;
        CREATE UNIQUE INDEX idx_pairing_codes_live_manual
          ON pairing_codes(protocol, manual_code)
          WHERE device_deleted_at IS NULL AND protocol <> 'homekit';

        CREATE TRIGGER trg_pairing_codes_follow_device_delete
          AFTER UPDATE OF deleted_at ON devices
          BEGIN
            UPDATE pairing_codes SET device_deleted_at = NEW.deleted_at WHERE device_id = NEW.id;
          END;

        DROP INDEX IF EXISTS idx_devices_qr_payload;
        DROP INDEX IF EXISTS idx_devices_manual_code;
        DROP INDEX IF EXISTS idx_devices_live_qr_payload;
        DROP INDEX IF EXISTS idx_devices_live_manual_code;
        ALTER TABLE devices DROP COLUMN qr_payload;
        ALTER TABLE devices DROP COLUMN manual_code;
        ALTER TABLE devices DROP COLUMN protocol;
      `);
    },
  },
  {
    // Rooms are now called areas (as in Home Assistant, where areas also have floors).
    // SQLite renames in place: every row stays, and the foreign key from devices follows
    // the renamed table. The pre-migration copy is taken before this runs, as always.
    version: 5,
    name: 'rename_rooms_to_areas',
    up: (sqlite) => {
      sqlite.exec(`
        ALTER TABLE rooms RENAME TO areas;
        ALTER TABLE devices RENAME COLUMN room_id TO area_id;
        DROP INDEX IF EXISTS idx_devices_room_id;
        CREATE INDEX IF NOT EXISTS idx_devices_area_id ON devices(area_id);
      `);
    },
  },
  {
    // Sync for clients that keep their own vault (the mobile app): a seq on every device,
    // area, category and tag from one counter, set by triggers; tombstones for deletions;
    // and the ops already handled per client. Existing rows are numbered oldest change first.
    // The tables and triggers are defined once, in shared/src/vault/syncSchema.ts.
    version: 6,
    name: 'sync',
    up: (sqlite) => addSyncSchema(betterSqliteDb(sqlite), (sql) => sqlite.exec(sql)),
  },
  {
    // A key of its own for each phone, so one can be cut off without changing the key every
    // other app uses. Only a hash of each key's secret is kept (see services/deviceTokens.ts).
    version: 7,
    name: 'device_tokens',
    up: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE device_tokens (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          secret_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          last_used_at TEXT
        );
      `);
    },
  },
  {
    // A device's ids in other systems, one per system (Home Assistant, Hubitat, a script's
    // source), each system's id on one device: sent by a script's import
    // (POST /api/v1/import/devices) or a link to Home Assistant, kept apart from our own ids so a
    // script's id can never land on one of your devices. Defined in shared/src/vault/schema.ts.
    version: 8,
    name: 'device_external_ids',
    up: (sqlite) =>
      sqlite.exec(DEVICE_EXTERNAL_IDS_SQL + DEVICE_EXTERNAL_IDS_UNIQUE_SQL + DEVICE_EXTERNAL_IDS_SYNC_SQL),
  },
  {
    // Generic per-integration server cache (device registries, SmartStart lists, etc.) so web
    // tabs and mobile clients read a fast local snapshot instead of hammering hubs live. Excluded
    // from backups and exports.
    version: 9,
    name: 'integration_cache',
    up: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS integration_cache (
          integration TEXT PRIMARY KEY,
          payload_json TEXT NOT NULL,
          fetched_at TEXT NOT NULL
        );
      `);
    },
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

export interface MigrationResult {
  fromVersion: number;
  toVersion: number;
  applied: string[];
  /** Path of the pre-migration snapshot, when one was taken. */
  snapshotPath: string | null;
}

function hasExistingSchema(sqlite: Database.Database): boolean {
  const row = sqlite
    .prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'devices'")
    .get() as { count: number };
  return row.count > 0;
}

/**
 * Brings the database up to LATEST_SCHEMA_VERSION.
 *
 * Before touching an existing vault, a full copy is written with `VACUUM INTO`
 * (WAL-consistent, and synchronous so it can run during boot), so a migration that
 * goes wrong can always be rolled back by restoring that file. Fresh databases skip it.
 */
export function runMigrations(
  sqlite: Database.Database,
  options: { backupsDir?: string; migrations?: Migration[] } = {}
): MigrationResult {
  const migrations = options.migrations ?? MIGRATIONS;
  const latest = migrations[migrations.length - 1]?.version ?? 0;
  const fromVersion = sqlite.pragma('user_version', { simple: true }) as number;

  if (fromVersion > latest) {
    throw new Error(
      `Database schema version ${fromVersion} is newer than this PairBasket build supports (${latest}). ` +
        'It was opened by a newer version — upgrade PairBasket rather than downgrading, or restore a backup taken with this version.'
    );
  }

  const pending = migrations.filter((m) => m.version > fromVersion);
  if (pending.length === 0) {
    return { fromVersion, toVersion: fromVersion, applied: [], snapshotPath: null };
  }

  let snapshotPath: string | null = null;
  if (options.backupsDir && hasExistingSchema(sqlite)) {
    fs.mkdirSync(options.backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    snapshotPath = path.join(options.backupsDir, `pre-migration-v${fromVersion}-to-v${latest}-${stamp}.db`);
    sqlite.prepare('VACUUM INTO ?').run(snapshotPath);
    // Like a backup, without the Home Assistant token: it sits beside them. A rollback with this
    // file means pasting the token again.
    withoutSecretsForBackup(snapshotPath);
  }

  const applied: string[] = [];
  for (const migration of pending) {
    sqlite.transaction(() => {
      migration.up(sqlite);
      // PRAGMA does not accept bound parameters; version is a trusted integer literal.
      sqlite.pragma(`user_version = ${Math.trunc(migration.version)}`);
    })();
    applied.push(`${migration.version}_${migration.name}`);
  }

  return { fromVersion, toVersion: latest, applied, snapshotPath };
}
