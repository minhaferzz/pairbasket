import { type ParsedPairingCode } from '../codes.js';
import { externalIdFor, type Device } from '../schemas.js';
import {
  ScriptImportQuerySchema,
  ScriptImportRequestSchema,
  ScriptImportOutcomeSchema,
  type ScriptDevice,
  type ScriptImportEntry,
  type ScriptImportOutcome,
  type ScriptImportResult,
} from '../scriptImport.js';
import { MAX_CODES_PER_DEVICE } from '../schemas.js';
import { parseCodeInputs, sameCode } from './codeRules.js';
import { VaultError } from './errors.js';
import { parseCodes } from './storeBase.js';
import type { UpdateDeviceInput } from './storeTypes.js';
import { TrashAndMergeStore } from './trashAndMerge.js';

export interface ScriptImportOptions {
  dryRun: boolean;
  strategy: 'skip' | 'overwrite';
  /** Which system the ids come from; '' for the default space. */
  source: string;
}

/** Whether no two devices can share this code: QR text, or a typed code that isn't HomeKit's. */
const isUnique = (code: ParsedPairingCode) => code.protocol !== 'homekit' || Boolean(code.qrPayload);

/** Thrown to undo a preview: it runs for real, then rolls back, so it can't differ from an import. */
class PreviewDone extends Error {}

/** What a device in the request turns out to be. */
type Match =
  { kind: 'none' } | { kind: 'device'; device: Device } | { kind: 'check'; reason: string; deviceId: string };

/**
 * Importing from a script (`POST /api/v1/import/devices`): a list of devices in a short form,
 * matched to the vault by the script's own ids (kept apart from ours, per source) and then by
 * code. When PairBasket can't tell which device one is, it changes nothing and says so (`check`).
 */
export abstract class ScriptImportStore extends TrashAndMergeStore {
  importDevices(rawDevices: unknown, rawOptions: Partial<ScriptImportOptions>): ScriptImportResult {
    const devices = ScriptImportRequestSchema.parse(rawDevices);
    const { strategy, source: defaultSource } = ScriptImportQuerySchema.parse({
      strategy: rawOptions.strategy,
      source: rawOptions.source,
    });
    const dryRun = rawOptions.dryRun ?? false;
    const entries: ScriptImportEntry[] = [];
    const created = { areas: 0, categories: 0 };

    const run = () => {
      // Ids are per source, so the same id from two systems in one list is two devices.
      const seenIds = new Set<string>();
      const idKey = (source: string, id: string) => `${source}\n${id}`;
      const seenCodes: ParsedPairingCode[] = [];
      // A unique code seen before is the same device. A typed HomeKit code may be a shared
      // default: it repeats only for a device with no id, which nothing else tells apart.
      const isRepeat = (item: ScriptDevice, source: string, codes: ParsedPairingCode[]) =>
        (item.id && seenIds.has(idKey(source, item.id))) ||
        codes.some((c) => seenCodes.some((s) => sameCode(s, c) && ((isUnique(s) && isUnique(c)) || !item.id)));
      for (const [index, item] of devices.entries()) {
        // A device's own source, else the request's.
        const source = item.source ?? defaultSource;
        const note = (outcome: ScriptImportOutcome, more: { reason?: string; deviceId?: string | null } = {}) =>
          entries.push({
            index,
            id: item.id ?? null,
            source,
            name: item.name ?? null,
            outcome,
            reason: more.reason ?? null,
            deviceId: more.deviceId ?? null,
          });

        let codes: ParsedPairingCode[];
        try {
          codes = parseCodes(() => parseCodeInputs(item.codes));
        } catch (err) {
          if (!(err instanceof VaultError)) throw err;
          note('invalid', { reason: err.message });
          continue;
        }
        if (isRepeat(item, source, codes)) {
          note('repeat');
          continue;
        }
        if (item.id) seenIds.add(idKey(source, item.id));
        seenCodes.push(...codes);

        // One device's changes land together: one the vault refuses part way (a code another
        // device has, say) is undone whole, not left restored from Trash or holding the id.
        const before = { ...created };
        try {
          this.db.transaction(() => {
            const match = this.findScriptMatch(source, item.id ?? null, codes);
            if (match.kind === 'check') {
              note('check', { reason: match.reason, deviceId: match.deviceId });
              return;
            }

            if (match.kind === 'none') {
              const device = this.createDevice({
                name: item.name,
                codes: item.codes,
                areaId: item.area ? this.listIdFor('areas', item.area, created) : null,
                categoryId: item.category ? this.listIdFor('categories', item.category, created) : null,
                locationDetail: item.locationDetail,
                manufacturer: item.manufacturer,
                model: item.model,
                serialNumber: item.serialNumber,
                notes: item.notes,
                purchaseDate: item.purchaseDate,
                status: item.status,
                isFavorite: item.isFavorite,
                tagNames: item.tags ?? [],
              });
              this.claimExternalId(device.id, source, item.id);
              note('new', { deviceId: dryRun ? null : device.id });
              return;
            }

            const existing = match.device;
            const newCodes = item.codes.filter((_, i) => !existing.codes.some((saved) => sameCode(saved, codes[i]!)));
            if (existing.codes.length + newCodes.length > MAX_CODES_PER_DEVICE) {
              note('check', {
                reason: `The saved device would have more than ${MAX_CODES_PER_DEVICE} codes.`,
                deviceId: existing.id,
              });
              return;
            }
            // A device deleted in the app stays deleted, unless the script asks to overwrite: a
            // script that sends its whole list every run would otherwise undo every delete.
            const inTrash = existing.deletedAt !== null;
            if (inTrash && strategy !== 'overwrite') {
              this.claimExternalId(existing.id, source, item.id);
              note('inTrash', { deviceId: existing.id });
              return;
            }
            if (inTrash && !this.restore(existing.id).ok) {
              note('check', { reason: 'It’s in Trash, and another device now has its code.', deviceId: existing.id });
              return;
            }
            // Its id from this system joins the ids it has from others.
            this.claimExternalId(existing.id, source, item.id);
            if (strategy === 'overwrite') {
              this.updateDevice(existing.id, this.scriptChanges(item, existing, newCodes, created));
              note(inTrash ? 'restored' : 'updated', { deviceId: existing.id });
            } else {
              note('saved', { deviceId: existing.id });
            }
          });
        } catch (err) {
          // Something about this device the vault won't take: report it and go on.
          if (!(err instanceof VaultError)) throw err;
          Object.assign(created, before);
          note('invalid', { reason: err.message });
        }
      }
      if (!dryRun) this.touchLists();
      if (dryRun) throw new PreviewDone();
    };

    try {
      this.db.transaction(run);
    } catch (err) {
      if (!(err instanceof PreviewDone)) throw err;
    }

    const counts = Object.fromEntries(
      ScriptImportOutcomeSchema.options.map((o) => [o, entries.filter((e) => e.outcome === o).length])
    ) as Record<ScriptImportOutcome, number>;
    return {
      dryRun,
      strategy,
      source: defaultSource,
      totalInFile: devices.length,
      counts,
      areasCreated: created.areas,
      categoriesCreated: created.categories,
      entries,
    };
  }

  /**
   * Which saved device (live or in Trash) a script's device is: by the script's id from this
   * source, else by code. A code that isn't unique (a typed HomeKit setup code that several
   * devices share, the usual default-code case) or codes on different devices can't settle it.
   */
  private findScriptMatch(source: string, externalId: string | null, codes: ParsedPairingCode[]): Match {
    if (externalId) {
      const holderId = this.externalIdHolder(source, externalId);
      if (holderId) {
        const device = this.getDevice(holderId, { includeDeleted: true })!;
        // The wrong id, say from a copied line: matching it would put this device's fields,
        // and its codes, on a device that isn't it.
        if (!codes.some((c) => device.codes.some((saved) => sameCode(saved, c)))) {
          return {
            kind: 'check',
            reason: 'That id belongs to a saved device with different codes.',
            deviceId: device.id,
          };
        }
        // Its other codes on another device: putting them on this one would be refused, or take
        // them from that device. Matched by code, the same list is a `check` too.
        const elsewhere = codes.map((c) => this.ownersOf(c, true)[0]).find((owner) => owner && owner !== device.id);
        if (elsewhere) {
          return { kind: 'check', reason: 'Its codes are on different saved devices.', deviceId: elsewhere };
        }
        return { kind: 'device', device };
      }
    }

    // A unique code settles it: QR text, or any typed code but HomeKit's.
    const owners = new Set<string>();
    for (const code of codes) {
      const owner = this.ownersOf(code, true)[0];
      if (owner) owners.add(owner);
    }
    if (owners.size > 1) {
      return { kind: 'check', reason: 'Its codes are on different saved devices.', deviceId: [...owners][0]! };
    }
    const [ownerId] = owners;
    if (ownerId) {
      const device = this.getDevice(ownerId, { includeDeleted: true })!;
      const savedId = externalIdFor(device, source);
      if (externalId && savedId && savedId !== externalId) {
        return {
          kind: 'check',
          reason: `A saved device has this code under another id: ${savedId}.`,
          deviceId: device.id,
        };
      }
      return { kind: 'device', device };
    }

    // Only typed HomeKit codes left, which devices can share. A device with any unique code
    // (such as a HomeKit QR payload or a Matter/Z-Wave code) must not fall back to matching
    // another unit that happens to share a default 8-digit HomeKit setup code.
    if (!codes.every((c) => c.protocol === 'homekit' && !c.qrPayload)) {
      return { kind: 'none' };
    }
    const candidates = new Set<string>();
    for (const code of codes) {
      for (const id of this.ownersOf(code, false)) {
        const holder = this.getDevice(id, { includeDeleted: true })!;
        const savedId = externalIdFor(holder, source);
        const other = externalId && savedId && savedId !== externalId;
        if (!other) candidates.add(id);
      }
    }
    if (candidates.size > 1) {
      return {
        kind: 'check',
        reason: 'Several saved devices have this HomeKit code. Give the device an id to add it.',
        deviceId: [...candidates][0]!,
      };
    }
    const [candidate] = candidates;
    return candidate
      ? { kind: 'device', device: this.getDevice(candidate, { includeDeleted: true })! }
      : { kind: 'none' };
  }

  /**
   * The saved devices that have this code: live ones if any, else ones in Trash. With `unique`,
   * by QR text or a code no two devices share (one at most); without, by a typed HomeKit
   * code, every holder (several devices can share a default code).
   */
  private ownersOf(code: ParsedPairingCode, unique: boolean): string[] {
    const holders = (deleted: boolean): string[] => {
      const where = `c.protocol = ? AND d.deleted_at IS ${deleted ? 'NOT NULL' : 'NULL'}`;
      const select = `SELECT DISTINCT d.id FROM pairing_codes c JOIN devices d ON d.id = c.device_id WHERE ${where}`;
      if (unique) {
        const byQr = code.qrPayload
          ? this.db.get<{ id: string }>(`${select} AND c.qr_payload = ?`, code.protocol, code.qrPayload)
          : undefined;
        if (byQr) return [byQr.id];
        if (code.protocol === 'homekit') return [];
        const byDigits = this.db.get<{ id: string }>(`${select} AND c.manual_code = ?`, code.protocol, code.manualCode);
        return byDigits ? [byDigits.id] : [];
      }
      if (code.protocol !== 'homekit') return [];
      return this.db
        .all<{ id: string }>(`${select} AND c.manual_code = ?`, code.protocol, code.manualCode)
        .map((r) => r.id);
    };
    const live = holders(false);
    return live.length ? live : holders(true);
  }

  /** The fields a script sent, as an update: what's left out stays; codes are only added. */
  private scriptChanges(
    item: ScriptDevice,
    existing: Device,
    newCodes: ScriptDevice['codes'],
    created: { areas: number; categories: number }
  ): UpdateDeviceInput {
    const changes: UpdateDeviceInput = {};
    for (const key of [
      'name',
      'locationDetail',
      'manufacturer',
      'model',
      'serialNumber',
      'notes',
      'purchaseDate',
      'status',
      'isFavorite',
    ] as const) {
      if (item[key] !== undefined) Object.assign(changes, { [key]: item[key] });
    }
    if (item.area !== undefined) changes.areaId = item.area ? this.listIdFor('areas', item.area, created) : null;
    if (item.category !== undefined) {
      changes.categoryId = item.category ? this.listIdFor('categories', item.category, created) : null;
    }
    if (item.tags !== undefined) changes.tagNames = item.tags ?? [];
    if (newCodes.length) changes.codes = [...existing.codes.map((c) => ({ id: c.id })), ...newCodes];
    return changes;
  }

  /** The area or category with this name (any case), made if there's none. */
  private listIdFor(table: 'areas' | 'categories', name: string, created: { areas: number; categories: number }) {
    const row = this.db.get<{ id: string }>(`SELECT id FROM ${table} WHERE LOWER(name) = LOWER(?)`, name.trim());
    if (row) return row.id;
    if (table === 'areas') {
      created.areas++;
      return this.createArea({ name }).id;
    }
    created.categories++;
    return this.createCategory({ name }).id;
  }
}
