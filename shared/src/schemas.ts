import { z } from 'zod';

export const DeviceStatusSchema = z.enum(['active', 'storage', 'retired']);
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

export const ProtocolSchema = z.enum(['matter']);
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

export const RoomSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(100),
  floor: z.string().max(100).nullable().optional(),
  icon: z.string().max(50).nullable().optional(),
  sortOrder: z.number().int().default(0),
});
export type Room = z.infer<typeof RoomSchema>;

export const CreateRoomSchema = z.object({
  name: z.string().trim().min(1).max(100),
  floor: z.string().trim().max(100).nullable().optional(),
  icon: z.string().trim().max(50).nullable().optional(),
  sortOrder: z.number().int().optional(),
});

export const UpdateRoomSchema = CreateRoomSchema.partial();

export const CategorySchema = z.object({
  id: z.string(),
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
  id: z.string(),
  name: z.string().min(1).max(60),
});
export type Tag = z.infer<typeof TagSchema>;

export const CreateTagSchema = z.object({
  name: z.string().trim().min(1).max(60),
});

export const DeviceSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  protocol: ProtocolSchema,
  qrPayload: z.string().nullable(),
  manualCode: z.string().nullable(),
  vendorId: z.number().int().nullable(),
  productId: z.number().int().nullable(),
  categoryId: z.string().nullable(),
  roomId: z.string().nullable(),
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
  decoded: DecodedMatterFieldsSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /**
   * Set when the device is in Trash (soft-deleted). Normal reads never return trashed
   * devices; `GET /devices?updatedSince=` does, so sync clients can drop them locally.
   */
  deletedAt: z.string().nullable().default(null),
});
export type Device = z.infer<typeof DeviceSchema>;

export const CreateDeviceSchema = z
  .object({
    name: z.string().trim().max(150).nullable().optional(),
    protocol: ProtocolSchema.optional().default('matter'),
    qrPayload: z.string().trim().nullable().optional(),
    manualCode: z.string().trim().nullable().optional(),
    categoryId: z.string().nullable().optional(),
    roomId: z.string().nullable().optional(),
    locationDetail: z.string().trim().max(250).nullable().optional(),
    manufacturer: z.string().trim().max(120).nullable().optional(),
    model: z.string().trim().max(120).nullable().optional(),
    serialNumber: z.string().trim().max(120).nullable().optional(),
    status: DeviceStatusSchema.optional().default('active'),
    isFavorite: z.boolean().optional().default(false),
    notes: z.string().max(4000).nullable().optional(),
    purchaseDate: z.string().max(32).nullable().optional(),
    tagNames: z.array(z.string().trim().min(1).max(60)).optional().default([]),
  })
  .refine((d) => Boolean(d.qrPayload || d.manualCode), {
    message: 'Either qrPayload or manualCode must be provided',
  });

export const UpdateDeviceSchema = z.object({
  name: z.string().trim().max(150).nullable().optional(),
  qrPayload: z.string().trim().nullable().optional(),
  manualCode: z.string().trim().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  roomId: z.string().nullable().optional(),
  locationDetail: z.string().trim().max(250).nullable().optional(),
  manufacturer: z.string().trim().max(120).nullable().optional(),
  model: z.string().trim().max(120).nullable().optional(),
  serialNumber: z.string().trim().max(120).nullable().optional(),
  status: DeviceStatusSchema.optional(),
  isFavorite: z.boolean().optional(),
  notes: z.string().max(4000).nullable().optional(),
  purchaseDate: z.string().max(32).nullable().optional(),
  tagNames: z.array(z.string().trim().min(1).max(60)).optional(),
});

export const ParseRequestSchema = z.object({
  payload: z.string().trim().min(1),
});

export const ParseResponseSchema = z.object({
  inputType: z.enum(['qr', 'manual']),
  qrPayload: z.string().nullable(),
  manualCode: z.string(),
  decoded: DecodedMatterFieldsSchema,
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
  duplicateDeviceId: z.string().nullable(),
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
});
export type MetaResponse = z.infer<typeof MetaResponseSchema>;

export const ExportDeviceSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  protocol: ProtocolSchema,
  qrPayload: z.string().nullable(),
  manualCode: z.string().nullable(),
  vendorId: z.number().int().nullable(),
  productId: z.number().int().nullable(),
  categoryId: z.string().nullable(),
  roomId: z.string().nullable(),
  locationDetail: z.string().nullable(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serialNumber: z.string().nullable(),
  status: DeviceStatusSchema,
  isFavorite: z.boolean(),
  notes: z.string().nullable(),
  purchaseDate: z.string().nullable(),
  tags: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ExportBundleSchema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  appVersion: z.string(),
  rooms: z.array(RoomSchema),
  categories: z.array(CategorySchema),
  tags: z.array(TagSchema),
  devices: z.array(ExportDeviceSchema),
});
export type ExportBundle = z.infer<typeof ExportBundleSchema>;
