import { z } from 'zod';

/**
 * The server's connection to Home Assistant (Settings › Integrations › Home Assistant): its
 * address and a long-lived access token, kept on the server. The token is never sent back.
 */

/** Home Assistant's device ids: 32 hex digits. */
export const HomeAssistantDeviceIdSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[0-9a-f]{32}$/, 'A Home Assistant device id is 32 hex digits.');

/**
 * The address to connect to: the origin of what was typed (`http://homeassistant.local:8123`),
 * so a pasted page address works too. Null when it isn't an http or https address.
 */
export function normalizeHomeAssistantUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  return url.origin;
}

/**
 * In the settings answer: where it connects, whether a token is saved (never the token), and
 * the Home Assistant devices set aside on the matching screen, which outlast a disconnect.
 */
export const HomeAssistantStatusSchema = z.object({
  url: z.string().nullable(),
  hasToken: z.boolean(),
  ignored: z.array(z.string()).default([]),
});
export type HomeAssistantStatus = z.infer<typeof HomeAssistantStatusSchema>;

/** Setting Home Assistant devices aside (Ignore), or taking them back (Stop ignoring). */
export const HomeAssistantIgnoredRequestSchema = z.object({
  add: z.array(HomeAssistantDeviceIdSchema).max(5000).default([]),
  remove: z.array(HomeAssistantDeviceIdSchema).max(5000).default([]),
});
export type HomeAssistantIgnoredRequest = z.input<typeof HomeAssistantIgnoredRequestSchema>;

const UrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((s) => normalizeHomeAssistantUrl(s) !== null, 'Use Home Assistant’s http or https address.');
const TokenSchema = z.string().trim().max(2000);

/** Saving the connection. A blank token keeps the saved one, only while the address stays the same. */
export const HomeAssistantConnectionSchema = z.object({
  url: UrlSchema,
  token: TokenSchema.optional(),
});
export type HomeAssistantConnection = z.infer<typeof HomeAssistantConnectionSchema>;

/** Testing a connection before saving it: what's left out is the saved one. */
export const HomeAssistantTestRequestSchema = z.object({
  url: UrlSchema.optional(),
  token: TokenSchema.optional(),
});

export const HomeAssistantTestResultSchema = z.object({
  version: z.string(),
  deviceCount: z.number().int(),
});
export type HomeAssistantTestResult = z.infer<typeof HomeAssistantTestResultSchema>;

/** A device in Home Assistant's device registry, as PairBasket shows it. */
export const HomeAssistantDeviceSchema = z.object({
  id: z.string(),
  /** The name given in Home Assistant, else the integration's. */
  name: z.string(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serialNumber: z.string().nullable(),
  /** Its area's name. */
  area: z.string().nullable(),
  /** The integration it comes from, such as `zwave_js`, `matter` or `hue`. */
  integration: z.string().nullable(),
  /**
   * A Z-Wave device's DSK, from Z-Wave JS's SmartStart list: only devices added by scanning their
   * QR code are on it. Home Assistant keeps no other pairing codes.
   */
  zwaveDsk: z.string().optional(),
});
export type HomeAssistantDevice = z.infer<typeof HomeAssistantDeviceSchema>;

/**
 * Whether Z-Wave JS's SmartStart list was read for the DSKs: `read`, with how many it had;
 * `noZWave`, no Z-Wave devices to read it for; `notAdmin`, the token isn't an administrator's,
 * and only theirs may read it; `failed`, Home Assistant wouldn't give it.
 */
export const HomeAssistantSmartStartSchema = z.object({
  status: z.enum(['read', 'noZWave', 'notAdmin', 'failed']),
  codes: z.number().int(),
});
export type HomeAssistantSmartStart = z.infer<typeof HomeAssistantSmartStartSchema>;

export const HomeAssistantDevicesResponseSchema = z.object({
  /** The address connected to; a device's page is `<url>/config/devices/device/<id>`. */
  url: z.string(),
  version: z.string(),
  devices: z.array(HomeAssistantDeviceSchema),
  smartStart: HomeAssistantSmartStartSchema.optional(),
  /** ISO timestamp of when the server fetched this snapshot from Home Assistant. */
  fetchedAt: z.string().optional(),
});
export type HomeAssistantDevicesResponse = z.infer<typeof HomeAssistantDevicesResponseSchema>;

export const HomeAssistantLinksRequestSchema = z.object({
  links: z
    .array(z.object({ deviceId: z.string().min(1), haDeviceId: HomeAssistantDeviceIdSchema }))
    .min(1)
    .max(2000)
    // A device can have one Home Assistant link, so twice in one request is a mistake: only the
    // last would stay, though both would be reported linked.
    .refine((links) => new Set(links.map((l) => l.deviceId)).size === links.length, 'Each device at most once'),
});
export type HomeAssistantLinksRequest = z.infer<typeof HomeAssistantLinksRequestSchema>;

export const HomeAssistantLinkOutcomeSchema = z.enum(['linked', 'taken', 'missing']);
export type HomeAssistantLinkOutcome = z.infer<typeof HomeAssistantLinkOutcomeSchema>;

export const HomeAssistantLinksResultSchema = z.object({
  linked: z.number().int(),
  results: z.array(
    z.object({
      deviceId: z.string(),
      haDeviceId: z.string(),
      /** `taken`: another device has that Home Assistant device; `missing`: the device is gone. */
      outcome: HomeAssistantLinkOutcomeSchema,
      existingDeviceId: z.string().nullable(),
    })
  ),
});
export type HomeAssistantLinksResult = z.infer<typeof HomeAssistantLinksResultSchema>;

/**
 * Linking to Home Assistant in numbers, for the dashboard strip: phones may read it, as it holds
 * no codes. Counts only Home Assistant can tell are null when its devices couldn't be read.
 */
export const HomeAssistantSummaryResponseSchema = z.object({
  connected: z.boolean(),
  total: z.number().int(),
  linked: z.number().int(),
  suggested: z.number().int().nullable(),
  zwaveCodes: z.number().int().nullable(),
  needsRepair: z.number().int().nullable(),
  /** When the server last read Home Assistant's devices, if it has. */
  fetchedAt: z.string().nullable(),
});
export type HomeAssistantSummaryResponse = z.infer<typeof HomeAssistantSummaryResponseSchema>;
