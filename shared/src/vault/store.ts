import type { ImportSummary } from '../api.js';
import { PairingCodeError, parsePairingInput, type ParsedPairingCode } from '../codes.js';
import { ImportBundleSchema, upgradeExportBundle, type ExportBundle } from '../schemas.js';
import { assertDistinct, matterIdentity, reparse, sameCode, type CodeIdentity } from './codeRules.js';
import { type SqlValue } from './sql.js';
import { ScriptImportStore } from './scriptImport.js';
import { type DeviceRow, DEVICE_COLUMNS, lower, groupBy } from './storeBase.js';
import type { ImportOptions, ImportOutcome, UpdateDeviceInput } from './storeTypes.js';
import {
  ZWaveJsUiImportRequestSchema,
  readZWaveJsUiEntries,
  type ZWaveJsUiImportResult,
  type ZWaveJsUiOutcome,
} from '../zwaveJsUi.js';

export * from './storeTypes.js';

/** Thrown to roll back a dry-run import so previews run the exact same checks as real imports. */
class ImportDryRunRollback extends Error {}

/**
 * Every rule for reading and changing a vault: devices and their codes, Trash, merge,
 * areas, categories, tags, export and import. The server's API and the phone's local vault
 * both run on it, so a duplicate code or a merge comes out the same everywhere.
 *
 * Methods are synchronous and throw VaultError for anything the user can fix. Maker and
 * model lookups and photo files are the caller's job: they need the network or a disk.
 *
 * Built in layers, one file per area: storeBase, lists, deviceReads, deviceWrites,
 * trashAndMerge, and here export and import.
 */
export class VaultStore extends ScriptImportStore {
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
    const externalByDevice = groupBy(
      this.db.all<{ deviceId: string; source: string; id: string }>(
        `SELECT e.device_id AS deviceId, e.source, e.external_id AS id
         FROM device_external_ids e JOIN devices d ON d.id = e.device_id
         WHERE d.deleted_at IS NULL ORDER BY e.source`
      ),
      (r) => r.deviceId,
      (r) => ({ source: r.source, id: r.id })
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
        external: externalByDevice.get(d.id) ?? [],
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
          this.db.run(
            'INSERT OR IGNORE INTO areas (id, name, floor, icon, sort_order) VALUES (?, ?, ?, ?, ?)',
            a.id,
            a.name,
            a.floor ?? null,
            a.icon ?? null,
            a.sortOrder ?? 0
          );
        }
      );
      const categoryIds = this.matchLists(
        bundle.categories,
        this.db.all<{ id: string; name: string }>('SELECT id, name FROM categories'),
        (c) => {
          summary.categoriesCreated++;
          this.db.run(
            'INSERT OR IGNORE INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)',
            c.id,
            c.name,
            c.icon ?? null,
            c.color ?? null
          );
        }
      );

      for (const [index, item] of bundle.devices.entries()) {
        const note = (outcome: ImportOutcome) => {
          summary[outcome]++;
          options.onDevice?.(index, outcome);
        };
        // Re-parse every code: it normalizes formatting and drops anything unreadable.
        let codes: ParsedPairingCode[];
        try {
          codes = item.codes.map(reparse);
          assertDistinct(codes);
        } catch (err) {
          if (!(err instanceof PairingCodeError)) throw err;
          note('invalid');
          continue;
        }
        if (codes.length === 0) {
          note('invalid');
          continue;
        }
        const identity = matterIdentity(codes);
        const existing = this.findImportMatch(item.id, codes);
        // Matched by id alone, with none of the same codes: the wrong id (a line copied from
        // another device), not this device. Taking the file's version would replace its codes.
        if (existing?.by === 'id' && !this.sharesCode(existing.id, codes)) {
          note('skipped');
          continue;
        }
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
          note('skipped');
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
            note('skipped');
            continue;
          }
          if (fromTrash) note('restored');
          else note('updated');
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
          // The file's ids join the device's; one it already has from that source stays.
          for (const e of item.external) this.claimExternalId(existing.id, e.source, e.id);
        } else {
          note('added');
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
          for (const e of item.external) this.claimExternalId(id, e.source, e.id);
        }
      }
    };

    if (options.dryRun) {
      try {
        this.db.transaction(() => {
          run();
          throw new ImportDryRunRollback();
        });
      } catch (err) {
        if (!(err instanceof ImportDryRunRollback)) throw err;
      }
    } else {
      this.db.transaction(() => {
        run();
        this.touchLists();
      });
    }
    return summary;
  }

  /**
   * Imports Z-Wave JS UI's SmartStart list (its `provisioningEntries.json`): one device per
   * DSK, named and placed from the entry. A DSK already in the vault, scanned or typed, is left
   * as it is; one in Trash comes back, keeping its existing codes, notes, tags and category,
   * unless another of its codes is on a live device now (`trashBlocked`).
   */
  importZWaveJsUi(rawEntries: unknown, options: { dryRun: boolean; appVersion: string }): ZWaveJsUiImportResult {
    const read = readZWaveJsUiEntries(ZWaveJsUiImportRequestSchema.parse(rawEntries));
    const outcomes = new Map<number, ZWaveJsUiOutcome>();
    // A DSK seen earlier in the same file: only its first entry goes in.
    const seen = new Set<string>();
    const unique = read.filter((d) => {
      if (d.dsk === null) return true;
      if (seen.has(d.dsk)) {
        outcomes.set(d.index, 'repeat');
        return false;
      }
      seen.add(d.dsk);
      return true;
    });

    let areasCreated = 0;
    const run = () => {
      const areaIds = new Map(this.listAreas().map((a) => [lower(a.name), a.id]));
      const areaIdFor = (location: string | null): string | null => {
        if (!location) return null;
        const key = lower(location);
        const existing = areaIds.get(key);
        if (existing) return existing;
        const created = this.createArea({ name: location });
        areaIds.set(key, created.id);
        areasCreated++;
        return created.id;
      };

      for (const d of unique) {
        if (d.dsk === null) {
          outcomes.set(d.index, 'invalid');
          continue;
        }
        let code: ParsedPairingCode;
        try {
          code = parsePairingInput(d.dsk, 'zwave');
        } catch {
          outcomes.set(d.index, 'invalid');
          continue;
        }

        const match = this.findImportMatch('', [code]);
        if (match && match.deletedAt === null) {
          outcomes.set(d.index, 'saved');
          continue;
        }
        if (match && match.deletedAt !== null) {
          const restored = this.restore(match.id);
          if (!restored.ok) {
            // Still in Trash, not saved: another of its codes is on a live device now.
            outcomes.set(d.index, 'trashBlocked');
            continue;
          }
          outcomes.set(d.index, 'inTrash');
          const areaId = areaIdFor(d.location);
          const patch: UpdateDeviceInput = {};
          if (d.name) patch.name = d.name;
          if (d.manufacturer) patch.manufacturer = d.manufacturer;
          if (d.model) patch.model = d.model;
          if (areaId) patch.areaId = areaId;
          if (Object.keys(patch).length) this.updateDevice(match.id, patch);
          continue;
        }

        outcomes.set(d.index, 'new');
        const areaId = areaIdFor(d.location);
        this.createDevice({
          name: d.name,
          codes: [{ payload: d.dsk, protocol: 'zwave' }],
          areaId,
          manufacturer: d.manufacturer,
          model: d.model,
        });
      }
    };

    if (options.dryRun) {
      try {
        this.db.transaction(() => {
          run();
          throw new ImportDryRunRollback();
        });
      } catch (err) {
        if (!(err instanceof ImportDryRunRollback)) throw err;
      }
    } else {
      this.db.transaction(() => {
        run();
        this.touchLists();
      });
    }

    const entries = read.map((d) => ({
      index: d.index,
      name: d.name,
      location: d.location,
      manufacturer: d.manufacturer,
      model: d.model,
      pin: d.pin,
      outcome: outcomes.get(d.index) ?? 'invalid',
    }));
    const count = (o: ZWaveJsUiOutcome) => entries.filter((e) => e.outcome === o).length;
    return {
      dryRun: options.dryRun,
      totalInFile: read.length,
      added: count('new'),
      skipped: count('saved') + count('repeat') + count('trashBlocked'),
      restored: count('inTrash'),
      invalid: count('invalid'),
      areasCreated,
      entries,
    };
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

  /**
   * The device a file entry refers to: the same id, else a device holding one of its codes. Live
   * wins over Trash, and of several in Trash, the one deleted last.
   */
  protected findImportMatch(
    id: string,
    codes: ParsedPairingCode[]
  ): { id: string; deletedAt: string | null; by: 'id' | 'code' } | undefined {
    const byId = this.db.get<{ id: string; deletedAt: string | null }>(
      'SELECT id, deleted_at AS deletedAt FROM devices WHERE id = ?',
      id
    );
    if (byId) return { ...byId, by: 'id' };
    for (const code of codes) {
      const byCode = this.db.get<{ id: string; deletedAt: string | null }>(
        `SELECT d.id, d.deleted_at AS deletedAt
         FROM pairing_codes c JOIN devices d ON d.id = c.device_id
         WHERE c.protocol = ?
           AND ((c.qr_payload IS NOT NULL AND c.qr_payload = ?) OR (c.protocol <> 'homekit' AND c.manual_code = ?))
         ORDER BY d.deleted_at IS NOT NULL, d.deleted_at DESC, d.id DESC
         LIMIT 1`,
        code.protocol,
        code.qrPayload,
        code.manualCode
      );
      if (byCode) return { ...byCode, by: 'code' };
    }
    return undefined;
  }

  /** Whether a saved device (live or in Trash) has any of these codes. */
  private sharesCode(deviceId: string, codes: CodeIdentity[]): boolean {
    const saved = this.db.all<CodeIdentity>(
      'SELECT protocol, qr_payload AS qrPayload, manual_code AS manualCode FROM pairing_codes WHERE device_id = ?',
      deviceId
    );
    return codes.some((c) => saved.some((s) => sameCode(s, c)));
  }
}
