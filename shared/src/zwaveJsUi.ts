import { z } from 'zod';
import type { ExportBundle } from './schemas.js';
import { parseZWaveDsk } from './zwave/smartStart.js';

/**
 * Z-Wave JS UI's SmartStart list, as its SmartStart page exports it (`provisioningEntries.json`):
 * an array of zwave-js provisioning entries with the fields Z-Wave JS UI adds. The file is the
 * page's own rows rather than a documented format, so only `dsk` is required and anything
 * unknown is kept out of the way. Its `status` is inverted by the page; it isn't used.
 */
export const ZWaveJsUiEntrySchema = z.looseObject({
  dsk: z.string().max(100).describe('The 40-digit DSK, as 8 dash-separated groups of 5 digits'),
  name: z.string().nullish().describe('The node name set on the SmartStart page'),
  location: z.string().nullish().describe('The node location set on the SmartStart page; becomes an area'),
  manufacturer: z.string().nullish().describe('From the Z-Wave device database, when the device is known'),
  label: z.string().nullish().describe('The product label from the device database, kept as the model'),
});
export type ZWaveJsUiEntry = z.infer<typeof ZWaveJsUiEntrySchema>;

/** At most this many entries in one import: far more than any Z-Wave network holds (232 nodes, or 4000 with Long Range). */
export const MAX_ZWAVE_JS_UI_ENTRIES = 5000;

export const ZWaveJsUiImportRequestSchema = z.array(ZWaveJsUiEntrySchema).max(MAX_ZWAVE_JS_UI_ENTRIES);

/**
 * What happens to one entry: `new` is added, `saved` is already in the vault (by its DSK)
 * and left as it is, `inTrash` comes back from Trash, `trashBlocked` is on a device in Trash
 * that can't come back because another of its codes is now on a live device, `invalid` has no
 * readable DSK, and `repeat` has the same DSK as an earlier entry in the file.
 */
export const ZWaveJsUiOutcomeSchema = z.enum(['new', 'saved', 'inTrash', 'trashBlocked', 'invalid', 'repeat']);
export type ZWaveJsUiOutcome = z.infer<typeof ZWaveJsUiOutcomeSchema>;

export const ZWaveJsUiImportEntrySchema = z.object({
  /** The entry's place in the file sent. */
  index: z.number().int(),
  name: z.string().nullable(),
  location: z.string().nullable(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  /** The DSK's first group, the S2 PIN; null for an unreadable DSK. The full DSK isn't sent back. */
  pin: z.string().nullable(),
  outcome: ZWaveJsUiOutcomeSchema,
});
export type ZWaveJsUiImportEntry = z.infer<typeof ZWaveJsUiImportEntrySchema>;

/** What an import from Z-Wave JS UI did, or would do (a dry run), entry by entry. */
export const ZWaveJsUiImportResultSchema = z.object({
  dryRun: z.boolean(),
  totalInFile: z.number().int(),
  added: z.number().int(),
  /** Already in the vault and left as they are, counting repeats within the file and devices Trash can't give back. */
  skipped: z.number().int(),
  restored: z.number().int(),
  invalid: z.number().int(),
  areasCreated: z.number().int(),
  entries: z.array(ZWaveJsUiImportEntrySchema),
});
export type ZWaveJsUiImportResult = z.infer<typeof ZWaveJsUiImportResultSchema>;

/** Trimmed and cut to `max`, or null when there's nothing left. */
function text(value: string | null | undefined, max: number): string | null {
  const s = value?.trim().slice(0, max).trim();
  return s ? s : null;
}

/** An entry's fields as PairBasket keeps them, its DSK checked. */
export interface ZWaveJsUiDevice {
  index: number;
  /** Normalized `12345-…`, or null when unreadable. */
  dsk: string | null;
  pin: string | null;
  name: string | null;
  location: string | null;
  manufacturer: string | null;
  model: string | null;
}

/**
 * Reads each entry: name (or else the product label), location, maker and model, cut to
 * what a device holds. The DSK is checked here only to show its PIN and to spot repeats;
 * the import parses it again like any other code.
 */
export function readZWaveJsUiEntries(entries: ZWaveJsUiEntry[]): ZWaveJsUiDevice[] {
  return entries.map((entry, index) => {
    let dsk: string | null = null;
    let pin: string | null = null;
    try {
      ({ dsk, pin } = parseZWaveDsk(entry.dsk));
    } catch {
      // Left null: the entry is reported as invalid.
    }
    const label = text(entry.label, 120);
    return {
      index,
      dsk,
      pin,
      name: text(entry.name, 150) ?? text(entry.label, 150),
      location: text(entry.location, 100),
      manufacturer: text(entry.manufacturer, 120),
      model: label,
    };
  });
}

/**
 * A `vault.json` bundle with one device per entry (a single Z-Wave code: the DSK, with no QR
 * text, since Z-Wave JS UI doesn't keep it), and an area for each location. Areas match the
 * vault's by name on import, so "Kitchen" reuses the Kitchen you have.
 */
export function zwaveJsUiBundle(
  devices: ZWaveJsUiDevice[],
  options: { newId: () => string; now: string; appVersion: string }
): ExportBundle {
  const areaIds = new Map<string, string>();
  for (const d of devices) {
    const key = d.location?.toLowerCase();
    if (key && !areaIds.has(key)) areaIds.set(key, options.newId());
  }
  const areas = [...areaIds.keys()].map((key) => {
    const name = devices.find((d) => d.location?.toLowerCase() === key)!.location!;
    return { id: areaIds.get(key)!, name, floor: null, icon: null, sortOrder: 0 };
  });
  return {
    schemaVersion: 2,
    exportedAt: options.now,
    appVersion: options.appVersion,
    areas,
    categories: [],
    tags: [],
    devices: devices.map((d) => ({
      id: options.newId(),
      name: d.name,
      // An unreadable DSK goes in as it is: the import reports it as invalid.
      codes: [{ protocol: 'zwave' as const, qrPayload: null, manualCode: d.dsk ?? '' }],
      vendorId: null,
      productId: null,
      categoryId: null,
      areaId: d.location ? (areaIds.get(d.location.toLowerCase()) ?? null) : null,
      locationDetail: null,
      manufacturer: d.manufacturer,
      model: d.model,
      serialNumber: null,
      status: 'active' as const,
      isFavorite: false,
      notes: null,
      purchaseDate: null,
      tags: [],
      createdAt: options.now,
      updatedAt: options.now,
      external: [],
    })),
  };
}
