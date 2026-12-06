import { z } from 'zod';
import { HomeAssistantDeviceIdSchema } from './homeAssistantApi.js';

export const DeviceStatusSchema = z.enum(['active', 'storage', 'retired']);
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

export const ProtocolSchema = z.enum(['matter', 'homekit', 'zwave']);
export type Protocol = z.infer<typeof ProtocolSchema>;

export const DecodedMatterFieldsSchema = z.object({
  kind: z.enum(['qr', 'manual']),
  version: z.number().int().optional(),
  vendorId: z.number().int().optional(),
  productId: z.number().int().optional(),
  commissioningFlow: z.number().int().optional(),
  discoveryCapabilities: z.number().int().optional(),
  discriminator: z.number().int().optional(),
  shortDiscriminator: z.number().int(),
  passcode: z.number().int(),
  serialNumber: z.string().optional(),
  payloadCount: z.number().int().default(1),
});
export type DecodedMatterFields = z.infer<typeof DecodedMatterFieldsSchema>;

export const DecodedHomeKitFieldsSchema = z.object({
  kind: z.enum(['qr', 'manual']),
  /** Formatted `XXX-XX-XXX`. */
  setupCode: z.string(),
  setupId: z.string().optional(),
  category: z.number().int().optional(),
  categoryName: z.string().nullable().optional(),
  flags: z.number().int().optional(),
  transports: z.array(z.enum(['ip', 'ble'])).optional(),
});
export type DecodedHomeKitFields = z.infer<typeof DecodedHomeKitFieldsSchema>;

export const ZWaveSecurityClassSchema = z.enum(['s2Unauthenticated', 's2Authenticated', 's2AccessControl', 's0Legacy']);

export const DecodedZWaveFieldsSchema = z.object({
  kind: z.enum(['qr', 'manual']),
  /** 8 dash-separated groups of 5 digits. */
  dsk: z.string(),
  /** The first DSK group: what a controller asks for during S2 inclusion. */
  pin: z.string(),
  version: z.enum(['s2', 'smartstart']).optional(),
  securityClasses: z.array(ZWaveSecurityClassSchema).optional(),
  genericDeviceClass: z.number().int().optional(),
  specificDeviceClass: z.number().int().optional(),
  installerIconType: z.number().int().optional(),
  manufacturerId: z.number().int().optional(),
  productType: z.number().int().optional(),
  productId: z.number().int().optional(),
  applicationVersion: z.string().optional(),
});
export type DecodedZWaveFields = z.infer<typeof DecodedZWaveFieldsSchema>;

const codeFields = {
  /** The QR payload exactly as scanned, or null for a typed code. */
  qrPayload: z.string().nullable(),
  /**
   * The code as typed on a controller, formatted the way its ecosystem prints it:
   * Matter `3497-011-2332`, HomeKit `482-91-357`, Z-Wave DSK `18234-50219-…`.
   */
  manualCode: z.string(),
};

/** A parsed code before it is saved: what /parse returns. */
export const PairingCodeDraftSchema = z.discriminatedUnion('protocol', [
  z.object({ protocol: z.literal('matter'), ...codeFields, decoded: DecodedMatterFieldsSchema.nullable() }),
  z.object({ protocol: z.literal('homekit'), ...codeFields, decoded: DecodedHomeKitFieldsSchema.nullable() }),
  z.object({ protocol: z.literal('zwave'), ...codeFields, decoded: DecodedZWaveFieldsSchema.nullable() }),
]);
export type PairingCodeDraft = z.infer<typeof PairingCodeDraftSchema>;

const savedCodeFields = { id: z.string(), createdAt: z.string() };

/** A code saved on a device. A device has one or more; the first is its primary code. */
export const PairingCodeSchema = z.discriminatedUnion('protocol', [
  z.object({
    protocol: z.literal('matter'),
    ...codeFields,
    ...savedCodeFields,
    decoded: DecodedMatterFieldsSchema.nullable(),
  }),
  z.object({
    protocol: z.literal('homekit'),
    ...codeFields,
    ...savedCodeFields,
    decoded: DecodedHomeKitFieldsSchema.nullable(),
  }),
  z.object({
    protocol: z.literal('zwave'),
    ...codeFields,
    ...savedCodeFields,
    decoded: DecodedZWaveFieldsSchema.nullable(),
  }),
]);
export type PairingCode = z.infer<typeof PairingCodeSchema>;

/**
 * A code to add: a scanned QR payload or a typed code. `protocol` only matters for typed
 * digits; a QR payload names its own protocol.
 */
/**
 * A record's id, as a backup or an app may supply it: letters, digits, "-" and "_" (the UUIDs
 * PairBasket makes, and the built-in category ids such as `cat_lighting`). Never a path.
 */
export const RecordIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,100}$/, 'An id is 1 to 100 letters, digits, "-" or "_"');

/** Which system a script's ids come from: "homeassistant", "my-sheet". '' is the default space. */
export const ExternalSourceSchema = z
  .string()
  .regex(/^[A-Za-z0-9._-]{0,100}$/, 'A source is up to 100 letters, digits, ".", "-" or "_"')
  // Any case, so HomeAssistant and homeassistant aren't two sets of ids.
  .toLowerCase();

/** A device's id in another system: anything up to 200 characters. */
export const ExternalIdSchema = z.string().trim().min(1).max(200);

/** How many systems a device can have an id in. */
export const MAX_EXTERNAL_IDS = 20;

/** A device's id in one other system: the system's name (`source`, '' for none) and the id there. */
export const ExternalRefSchema = z.object({ source: ExternalSourceSchema, id: ExternalIdSchema });
export type ExternalRef = z.infer<typeof ExternalRefSchema>;

/** A device's ids in other systems, at most one per system. */
export const ExternalRefListSchema = z
  .array(ExternalRefSchema)
  .max(MAX_EXTERNAL_IDS)
  .refine((list) => new Set(list.map((e) => e.source)).size === list.length, 'One id per source');

/** A change to a device's id in one system: `id` sets it (replacing the one it had), null forgets it. */
export const ExternalChangeSchema = z.object({ source: ExternalSourceSchema, id: ExternalIdSchema.nullable() });
export type ExternalChange = z.infer<typeof ExternalChangeSchema>;

/** Changes to a device's ids in other systems, at most one per system. */
export const ExternalChangeListSchema = z
  .array(ExternalChangeSchema)
  .max(MAX_EXTERNAL_IDS)
  .refine((list) => new Set(list.map((e) => e.source)).size === list.length, 'One change per source');

/** The device's id from this system, or null. */
export function externalIdFor(device: { external: readonly ExternalRef[] }, source: string): string | null {
  return device.external.find((e) => e.source === source)?.id ?? null;
}

export const PairingCodeInputSchema = z.object({
  payload: z.string().trim().min(1).max(4096),
  protocol: ProtocolSchema.optional(),
});
export type PairingCodeInput = z.infer<typeof PairingCodeInputSchema>;

/** In an update, the device's full set of codes: existing ones by id, new ones by payload. */
export const PairingCodeUpdateSchema = z.union([z.object({ id: z.string().min(1) }), PairingCodeInputSchema]);
export type PairingCodeUpdate = z.infer<typeof PairingCodeUpdateSchema>;

export const MAX_CODES_PER_DEVICE = 10;

export const AreaSchema = z.object({
  id: RecordIdSchema,
  name: z.string().min(1).max(100),
  floor: z.string().max(100).nullable().optional(),
  icon: z.string().max(50).nullable().optional(),
  sortOrder: z.number().int().default(0),
});
export type Area = z.infer<typeof AreaSchema>;

export const CreateAreaSchema = z.object({
  name: z.string().trim().min(1).max(100),
  floor: z.string().trim().max(100).nullable().optional(),
  icon: z.string().trim().max(50).nullable().optional(),
  sortOrder: z.number().int().optional(),
});

export const UpdateAreaSchema = CreateAreaSchema.partial();

export const CategorySchema = z.object({
  id: RecordIdSchema,
  name: z.string().min(1).max(100),
  icon: z.string().max(50).nullable().optional(),
  color: z.string().max(32).nullable().optional(),
});
export type Category = z.infer<typeof CategorySchema>;

export const CreateCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  icon: z.string().trim().max(50).nullable().optional(),
  color: z.string().trim().max(32).nullable().optional(),
});

export const UpdateCategorySchema = CreateCategorySchema.partial();

export const TagSchema = z.object({
  id: RecordIdSchema,
  name: z.string().min(1).max(60),
});
export type Tag = z.infer<typeof TagSchema>;

export const CreateTagSchema = z.object({
  name: z.string().trim().min(1).max(60),
});

export const DeviceSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  /** Every pairing code for this device, primary first. Never empty. */
  codes: z.array(PairingCodeSchema),
  /** Matter vendor and product id, from the first Matter code that carries them. */
  vendorId: z.number().int().nullable(),
  productId: z.number().int().nullable(),
  categoryId: z.string().nullable(),
  areaId: z.string().nullable(),
  locationDetail: z.string().nullable(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serialNumber: z.string().nullable(),
  status: DeviceStatusSchema,
  isFavorite: z.boolean(),
  notes: z.string().nullable(),
  stickerImagePath: z.string().nullable(),
  deviceImagePath: z.string().nullable(),
  purchaseDate: z.string().nullable(),
  tags: z.array(TagSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
  /**
   * Set when the device is in Trash (soft-deleted). Normal reads never return trashed
   * devices; `GET /devices?updatedSince=` does, so sync clients can drop them locally.
   */
  deletedAt: z.string().nullable().default(null),
  /**
   * The device's ids in other systems, at most one per system: from a script's import
   * (\`POST /api/v1/import/devices\`) or a link to Home Assistant. \`source\` names the system ('' for
   * none). Sorted by source; empty for a device no other system knows.
   */
  external: z.array(z.object({ source: z.string(), id: z.string() })).default([]),
});
export type Device = z.infer<typeof DeviceSchema>;

export const CreateDeviceSchema = z.object({
  name: z.string().trim().max(150).nullable().optional(),
  codes: z.array(PairingCodeInputSchema).min(1).max(MAX_CODES_PER_DEVICE),
  categoryId: z.string().nullable().optional(),
  areaId: z.string().nullable().optional(),
  locationDetail: z.string().trim().max(250).nullable().optional(),
  manufacturer: z.string().trim().max(120).nullable().optional(),
  model: z.string().trim().max(120).nullable().optional(),
  serialNumber: z.string().trim().max(120).nullable().optional(),
  status: DeviceStatusSchema.optional().default('active'),
  isFavorite: z.boolean().optional().default(false),
  notes: z.string().max(4000).nullable().optional(),
  purchaseDate: z.string().max(32).nullable().optional(),
  tagNames: z.array(z.string().trim().min(1).max(60)).optional().default([]),
});

export const UpdateDeviceSchema = z.object({
  name: z.string().trim().max(150).nullable().optional(),
  /** Replaces the device's codes: keep existing ones by id, add new ones by payload. */
  codes: z.array(PairingCodeUpdateSchema).min(1).max(MAX_CODES_PER_DEVICE).optional(),
  categoryId: z.string().nullable().optional(),
  areaId: z.string().nullable().optional(),
  locationDetail: z.string().trim().max(250).nullable().optional(),
  manufacturer: z.string().trim().max(120).nullable().optional(),
  model: z.string().trim().max(120).nullable().optional(),
  serialNumber: z.string().trim().max(120).nullable().optional(),
  status: DeviceStatusSchema.optional(),
  isFavorite: z.boolean().optional(),
  notes: z.string().max(4000).nullable().optional(),
  purchaseDate: z.string().max(32).nullable().optional(),
  tagNames: z.array(z.string().trim().min(1).max(60)).optional(),
  /**
   * Changes to the device's ids in other systems, one per system, such as its Home Assistant
   * device: `{ source, id }` sets its id from that source (replacing the one it had), and
   * `{ source, id: null }` forgets it. Ids from sources not listed stay. Refused if another device
   * has that id from that source.
   */
  external: ExternalChangeListSchema.optional(),
});

export const ParseRequestSchema = z.object({
  payload: z.string().trim().min(1).max(4096),
  /** For typed digits only: which ecosystem the code is for. Guessed from the length if left out. */
  protocol: ProtocolSchema.optional(),
});

export const ParseResponseSchema = z.object({
  inputType: z.enum(['qr', 'manual']),
  code: PairingCodeDraftSchema,
  /** Matter only: every payload in a concatenated QR code. Empty for other protocols. */
  allPayloads: z.array(
    z.object({
      qrPayload: z.string().nullable(),
      manualCode: z.string(),
      vendorId: z.number().int().nullable(),
      productId: z.number().int().nullable(),
      discriminator: z.number().int().nullable(),
      shortDiscriminator: z.number().int(),
      passcode: z.number().int(),
      serialNumber: z.string().nullable(),
    })
  ),
  dcl: z
    .object({
      vendorName: z.string().nullable(),
      productName: z.string().nullable(),
      deviceType: z.string().nullable(),
      source: z.enum(['cache', 'live', 'none']),
    })
    .nullable(),
  /** A live device that already holds this code, if any. */
  duplicateDeviceId: z.string().nullable(),
  /**
   * Whether that duplicate blocks saving. It does, except for a typed HomeKit setup code:
   * some devices ship with the same default code, so a match is only a warning.
   */
  duplicateBlocking: z.boolean(),
});
export type ParseResponse = z.infer<typeof ParseResponseSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/**
 * What this server can do that older ones can't, named in `GET /api/v1/meta` so an app can tell
 * without comparing version numbers (an `edge` build's version doesn't say what's in it).
 *  - `externalIds`: devices keep one id per system (`external`), which sync and
 *    `PATCH /devices/{id}` can set and forget.
 */
export const SERVER_FEATURES = ['externalIds'] as const;
export type ServerFeature = (typeof SERVER_FEATURES)[number];

export const MetaResponseSchema = z.object({
  lastModified: z.string(),
  deviceCount: z.number().int(),
  unsortedCount: z.number().int(),
  appVersion: z.string(),
  authMode: z.enum(['none', 'proxy', 'apikey']),
  autoJsonMirror: z.boolean(),
  dclLookupEnabled: z.boolean(),
  authRequired: z.boolean().default(false),
  httpsEnabled: z.boolean().default(false),
  publicHttpsPort: z.number().int().nullable().default(null),
  /** Devices currently in Trash (restorable until purged). */
  trashCount: z.number().int().default(0),
  /** Days a deleted device stays in Trash before it is purged for good. */
  trashRetentionDays: z.number().int().default(30),
  /** The newest sync seq: a sync client is up to date when its cursor has reached it. */
  syncSeq: z.number().int().default(0),
  /** This vault's id, made once by the server: a phone connecting again checks it's the same vault. */
  vaultId: z.string().default(''),
  /** What this server can do (see SERVER_FEATURES). Missing from servers before the list. */
  features: z.array(z.string()).default([]),
});
export type MetaResponse = z.infer<typeof MetaResponseSchema>;

export const ExportCodeSchema = z.object({
  protocol: ProtocolSchema,
  qrPayload: z.string().max(4096).nullable(),
  manualCode: z.string().max(4096),
});

export const ExportDeviceSchema = z.object({
  id: RecordIdSchema,
  name: z.string().max(150).nullable(),
  codes: z.array(ExportCodeSchema).min(1).max(MAX_CODES_PER_DEVICE),
  vendorId: z.number().int().nullable(),
  productId: z.number().int().nullable(),
  categoryId: z.string().nullable(),
  areaId: z.string().nullable(),
  locationDetail: z.string().max(250).nullable(),
  manufacturer: z.string().max(120).nullable(),
  model: z.string().max(120).nullable(),
  serialNumber: z.string().max(120).nullable(),
  status: DeviceStatusSchema,
  isFavorite: z.boolean(),
  notes: z.string().max(4000).nullable(),
  purchaseDate: z.string().max(32).nullable(),
  tags: z.array(z.string().max(60)),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Its ids in other systems, one per system (see Device). Missing in older files. */
  external: ExternalRefListSchema.default([]),
});

export const ExportBundleSchema = z.object({
  schemaVersion: z.literal(2),
  exportedAt: z.string(),
  appVersion: z.string(),
  areas: z.array(AreaSchema),
  categories: z.array(CategorySchema),
  tags: z.array(TagSchema),
  devices: z.array(ExportDeviceSchema),
  /**
   * Home Assistant devices set aside on the matching screen (Ignore). Only the server's exports
   * carry it; an import adds them to the list.
   */
  homeAssistantIgnored: z.array(HomeAssistantDeviceIdSchema).max(5000).optional(),
});
export type ExportBundle = z.infer<typeof ExportBundleSchema>;

/**
 * Exports from PairBasket before multi-protocol codes: one Matter code per device, and
 * areas still called rooms (`rooms`, `roomId`).
 */
export const ExportBundleV1Schema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  appVersion: z.string(),
  rooms: z.array(AreaSchema),
  categories: z.array(CategorySchema),
  tags: z.array(TagSchema),
  devices: z.array(
    ExportDeviceSchema.omit({ codes: true, areaId: true }).extend({
      protocol: z.literal('matter').optional(),
      qrPayload: z.string().nullable(),
      manualCode: z.string().nullable(),
      roomId: z.string().nullable(),
    })
  ),
});
export type ExportBundleV1 = z.infer<typeof ExportBundleV1Schema>;

/** Converts a version 1 export to the current shape. A device with no code is kept codeless, and import reports it as invalid. */
export function upgradeExportBundle(bundle: ExportBundle | ExportBundleV1): ExportBundle {
  if (bundle.schemaVersion === 2) return bundle;
  const { rooms, ...rest } = bundle;
  return {
    ...rest,
    schemaVersion: 2,
    areas: rooms,
    devices: bundle.devices.map(({ protocol: _protocol, qrPayload, manualCode, roomId, ...device }) => {
      const payload = qrPayload ?? manualCode;
      return {
        ...device,
        areaId: roomId,
        codes: payload ? [{ protocol: 'matter' as const, qrPayload, manualCode: manualCode ?? payload }] : [],
      };
    }),
  };
}

/** Accepts both export versions. */
export const ImportBundleSchema = z.discriminatedUnion('schemaVersion', [
  ExportBundleSchema.extend({
    devices: z.array(ExportDeviceSchema.extend({ codes: z.array(ExportCodeSchema).max(MAX_CODES_PER_DEVICE) })),
  }),
  ExportBundleV1Schema,
]);
