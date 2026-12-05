import { z } from 'zod';
import {
  DeviceStatusSchema,
  ExternalIdSchema,
  ExternalSourceSchema,
  MAX_CODES_PER_DEVICE,
  PairingCodeInputSchema,
} from './schemas.js';

/**
 * One device sent by a script to `POST /api/v1/import/devices`. Only `codes` is required.
 * Areas, categories and tags are names, matched to the vault's (any case) or created.
 *
 * On a device already saved, with `strategy=overwrite`, a field left out keeps its saved value
 * and `null` clears it. Codes are only ever added: one already on the device stays, and codes
 * the device has that the file doesn't are kept.
 *
 * Unknown fields are refused, so a misspelled one (`areaId` for `area`) isn't silently dropped.
 */
export const ScriptDeviceSchema = z.strictObject({
  id: ExternalIdSchema.nullish().describe(
    'Your id for this device. Matches the same device on every run, and never one of PairBasket’s own ids.'
  ),
  source: ExternalSourceSchema.nullish().describe(
    'Which system this device’s id comes from. Defaults to the request’s `source`, so a list can combine systems.'
  ),
  codes: z.array(PairingCodeInputSchema).min(1).max(MAX_CODES_PER_DEVICE),
  name: z.string().trim().max(150).nullish(),
  area: z.string().trim().max(100).nullish().describe('An area name; one that doesn’t exist yet is created'),
  category: z.string().trim().max(100).nullish().describe('A category name; created if new'),
  tags: z.array(z.string().trim().min(1).max(60)).max(50).nullish().describe('Tag names; replace the device’s tags'),
  locationDetail: z.string().trim().max(250).nullish(),
  manufacturer: z.string().trim().max(120).nullish(),
  model: z.string().trim().max(120).nullish(),
  serialNumber: z.string().trim().max(120).nullish(),
  notes: z.string().max(4000).nullish(),
  purchaseDate: z.string().max(32).nullish(),
  status: DeviceStatusSchema.optional(),
  isFavorite: z.boolean().optional(),
});
export type ScriptDevice = z.infer<typeof ScriptDeviceSchema>;

/** At most this many devices in one request. */
export const MAX_SCRIPT_IMPORT_DEVICES = 5000;

export const ScriptImportRequestSchema = z.array(ScriptDeviceSchema).max(MAX_SCRIPT_IMPORT_DEVICES);

/** How to import: what to do with a device already saved, and whose ids these are. */
export const ScriptImportQuerySchema = z.object({
  strategy: z.enum(['skip', 'overwrite']).optional().default('skip'),
  source: ExternalSourceSchema.optional()
    .default('')
    .describe(
      'Which system the ids come from, such as "homeassistant", for devices that don’t give their own. Keeps each system’s ids apart.'
    ),
});

/**
 * What happens to one device:
 *  - `new`: added.
 *  - `saved`: already in the vault, left as it is (`strategy=skip`).
 *  - `updated`: already in the vault, given the fields sent (`strategy=overwrite`).
 *  - `inTrash`: deleted in the app, so left in Trash (`strategy=skip`).
 *  - `restored`: was in Trash; brought back, with the fields sent (`strategy=overwrite`).
 *  - `invalid`: a code can't be read, or the device can't be saved; `reason` says why.
 *  - `repeat`: the same id or code as an earlier device in the request.
 *  - `check`: PairBasket can't tell which device this is, so nothing changes; `reason` says why.
 */
export const ScriptImportOutcomeSchema = z.enum([
  'new',
  'saved',
  'updated',
  'inTrash',
  'restored',
  'invalid',
  'repeat',
  'check',
]);
export type ScriptImportOutcome = z.infer<typeof ScriptImportOutcomeSchema>;

export const ScriptImportEntrySchema = z.object({
  /** The device's place in the request. */
  index: z.number().int(),
  /** The id sent, if any. */
  id: z.string().nullable(),
  /** The system the id is from: the device's own `source`, else the request's. */
  source: z.string(),
  name: z.string().nullable(),
  outcome: ScriptImportOutcomeSchema,
  /** Why, for `invalid` and `check`. */
  reason: z.string().nullable(),
  /**
   * PairBasket's id for the device: the one matched, or the one made. Null for an unmatched
   * device in a preview, and for `invalid` and `repeat`.
   */
  deviceId: z.string().nullable(),
});
export type ScriptImportEntry = z.infer<typeof ScriptImportEntrySchema>;

export const ScriptImportResultSchema = z.object({
  dryRun: z.boolean(),
  strategy: z.enum(['skip', 'overwrite']),
  source: z.string(),
  totalInFile: z.number().int(),
  counts: z.object(
    Object.fromEntries(ScriptImportOutcomeSchema.options.map((o) => [o, z.number().int()])) as Record<
      ScriptImportOutcome,
      z.ZodNumber
    >
  ),
  areasCreated: z.number().int(),
  categoriesCreated: z.number().int(),
  entries: z.array(ScriptImportEntrySchema),
});
export type ScriptImportResult = z.infer<typeof ScriptImportResultSchema>;
