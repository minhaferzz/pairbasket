import { z } from 'zod';
import { HomeAssistantStatusSchema } from './homeAssistantApi.js';
import { ZWaveJsServerStatusSchema } from './zwaveJsServer.js';
import { ApiErrorSchema, DeviceSchema } from './schemas.js';

/**
 * What the server's API answers with, beyond the vault's own records: the server builds its
 * OpenAPI document from these, and the web and phone apps take their types from them, so the
 * three can't drift apart.
 */

/** One entry in the backup log (Settings › Backups). */
export const BackupLogItemSchema = z.object({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  filePath: z.string().nullable(),
  sizeBytes: z.number().int().nullable(),
  createdAt: z.string(),
  errorMessage: z.string().nullable(),
  /** False once the snapshot's files have been removed (only the newest AUTO_BACKUP_RETENTION are kept). */
  available: z.boolean(),
});
export type BackupLogItem = z.infer<typeof BackupLogItemSchema>;

/** The server-wide settings (Settings in the web app). `apiKey` only in answer to a rotation. */
export const SettingsResponseSchema = z.object({
  authMode: z.enum(['none', 'proxy', 'apikey']),
  autoJsonMirror: z.boolean(),
  mirrorLastSyncedAt: z.string().nullable(),
  mirrorExists: z.boolean(),
  dclLookupEnabled: z.boolean(),
  autoBackupCron: z.string(),
  autoBackupRetention: z.number().int(),
  /** Sites allowed to show PairBasket in a frame, such as a Home Assistant dashboard (FRAME_ANCESTORS). */
  frameAncestors: z.array(z.string()).default([]),
  hasApiKey: z.boolean(),
  apiKey: z.string().nullable().optional(),
  /** The connection to Home Assistant, if one is set up. */
  homeAssistant: HomeAssistantStatusSchema.default({ url: null, hasToken: false, ignored: [] }),
  /** The saved address of a Z-Wave JS server, if there is one. */
  zwaveJsServer: ZWaveJsServerStatusSchema.default({ url: null }),
});
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;

/** What a restore did, or would do (a dry run). */
export const ImportSummarySchema = z.object({
  dryRun: z.boolean(),
  strategy: z.enum(['skip', 'overwrite']),
  totalInFile: z.number().int(),
  added: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
  restored: z.number().int(),
  invalid: z.number().int(),
  areasCreated: z.number().int(),
  categoriesCreated: z.number().int(),
});
export type ImportSummary = z.infer<typeof ImportSummarySchema>;

/** A device in Trash, with when it was deleted and when it goes for good. */
export const TrashedDeviceSchema = DeviceSchema.extend({
  deletedAt: z.string(),
  purgeAt: z.string().describe('When this device will be permanently removed'),
});
export type TrashedDevice = z.infer<typeof TrashedDeviceSchema>;

/** Devices put back from Trash, and those refused because a live device now has their code. */
export const RestoreResponseSchema = z.object({
  restored: z.array(z.string()),
  conflicts: z.array(z.object({ id: z.string(), existingDeviceId: z.string() })),
});
export type RestoreResponse = z.infer<typeof RestoreResponseSchema>;

/** A phone with its own key: made when it connected, revocable on its own (Settings › Phones). */
export const PhoneKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type PhoneKey = z.infer<typeof PhoneKeySchema>;

/** A new phone key. The token is shown this once; the server keeps only its hash. */
export const NewPhoneKeySchema = PhoneKeySchema.extend({ token: z.string() });
export type NewPhoneKey = z.infer<typeof NewPhoneKeySchema>;

/** A one-time code for the Connect the app QR. */
export const PairingCodeResponseSchema = z.object({ code: z.string(), expiresAt: z.string() });
export type PairingCodeResponse = z.infer<typeof PairingCodeResponseSchema>;

/** An error answer from the API, with the server's code ("NOT_FOUND") and details. */
export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/**
 * Reads an API answer: its JSON, or undefined for one with no body (204). An error answer
 * throws an ApiClientError with the server's code and message, or a generic one when the body
 * isn't the API's error shape (a proxy's error page).
 */
export async function readApiResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok) {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON
    }
    const parsed = ApiErrorSchema.safeParse(body);
    if (parsed.success) {
      const { code, message, details } = parsed.data.error;
      throw new ApiClientError(res.status, code, message, details);
    }
    throw new ApiClientError(res.status, 'HTTP_ERROR', `Request failed (${res.status})`);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}
