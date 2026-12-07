import { z } from 'zod';
import { plural } from './format.js';
import { ZWaveJsUiEntrySchema } from './zwaveJsUi.js';

/**
 * A live connection to a Z-Wave JS server (Settings › Integrations › Z-Wave JS UI): the WebSocket
 * API that Z-Wave JS UI serves when its WS Server is on, as do Home Assistant's Z-Wave JS add-on
 * and a plain `zwave-js-server`. It has no login, so only the address is kept, and it's only read.
 */

/** The port the Z-Wave JS server listens on unless it's been changed. */
export const ZWAVE_JS_SERVER_DEFAULT_PORT = 3000;

const SCHEMES: Record<string, string> = { 'ws:': 'ws:', 'wss:': 'wss:', 'http:': 'ws:', 'https:': 'wss:' };

/**
 * The address to connect to, as an origin: `ws://` or `wss://`, with `http://` and `https://`
 * turned into those, and a bare `host` or `host:port` taken as `ws://`. Without a port, `ws://`
 * gets 3000, the server's own; `wss://` keeps 443, as it's usually behind a proxy. Null when it
 * isn't such an address.
 */
export function normalizeZWaveJsServerUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const text = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `ws://${trimmed}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const protocol = SCHEMES[url.protocol];
  if (!protocol || !url.hostname || url.username || url.password) return null;
  // A port written out stays, even one the URL parser drops as the scheme's default (`ws://h:80`).
  const written = /^[a-z]+:\/\/(?:\[[^\]]*\]|[^/:?#]*):(\d+)/i.exec(text)?.[1];
  const port = written ?? (protocol === 'ws:' ? String(ZWAVE_JS_SERVER_DEFAULT_PORT) : '');
  const host = url.hostname;
  return `${protocol}//${host}${port ? `:${Number(port)}` : ''}`;
}

const UrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (s) => normalizeZWaveJsServerUrl(s) !== null,
    'Use the Z-Wave JS server’s address, such as ws://192.168.1.10:3000.'
  )
  .describe('The Z-Wave JS server’s address: ws://, wss://, http://, https:// or host:port');

/** In the settings answer: the saved address, if there is one. */
export const ZWaveJsServerStatusSchema = z.object({
  url: z.string().nullable().describe('The saved address of the Z-Wave JS server, as an origin'),
});
export type ZWaveJsServerStatus = z.infer<typeof ZWaveJsServerStatusSchema>;

/** Saving the address. */
export const ZWaveJsServerConnectionSchema = z.object({ url: UrlSchema });
export type ZWaveJsServerConnection = z.infer<typeof ZWaveJsServerConnectionSchema>;

/** Reading the SmartStart list: from the address sent, else the saved one. */
export const ZWaveJsServerEntriesRequestSchema = z.object({ url: UrlSchema.optional() });
export type ZWaveJsServerEntriesRequest = z.infer<typeof ZWaveJsServerEntriesRequestSchema>;

/** The SmartStart list as read, in the shape the file import takes. */
export const ZWaveJsServerEntriesResponseSchema = z.object({
  url: z.string().describe('The address read from'),
  serverVersion: z.string().describe('The Z-Wave JS server’s version'),
  driverVersion: z.string().describe('The Z-Wave JS driver’s version'),
  entries: z
    .array(ZWaveJsUiEntrySchema)
    .describe(
      'The SmartStart entries with a DSK, with their name and location when set. Z-Wave JS UI sends no manufacturer or model.'
    ),
});
export type ZWaveJsServerEntriesResponse = z.infer<typeof ZWaveJsServerEntriesResponseSchema>;

/**
 * The Z-Wave JS server in numbers, for the dashboard strip: phones may read it, as it holds no
 * codes. Read from the server's saved copy of the SmartStart list.
 */
export const ZWaveJsServerSummaryResponseSchema = z.object({
  connected: z.boolean().describe('Whether an address is saved'),
  newEntries: z
    .number()
    .int()
    .nullable()
    .describe('SmartStart entries an import would add or bring back from Trash; null when the list couldn’t be read'),
  fetchedAt: z.string().nullable().describe('When the server last read the list, if it has'),
  problem: z
    .object({ code: z.string(), message: z.string() })
    .nullable()
    .default(null)
    .describe('Why the last read of the saved address failed, until a read works; null when it worked'),
});
export type ZWaveJsServerSummaryResponse = z.infer<typeof ZWaveJsServerSummaryResponseSchema>;

/** A failed read of the Z-Wave JS server, in a few words for the dashboard strip and Integrations list. */
export function zwaveJsServerProblem(code: string): string {
  switch (code) {
    case 'ZWJS_UNREACHABLE':
    case 'ZWJS_TIMEOUT':
      return 'Can’t reach the WS Server';
    case 'ZWJS_NOT_READY':
      return 'Z-Wave JS isn’t ready';
    case 'ZWJS_TOO_OLD':
      return 'Needs a newer Z-Wave JS UI';
    default:
      return 'Couldn’t read the SmartStart list';
  }
}

/**
 * The Z-Wave JS server summary in words, as the dashboard strip shows it on the web and on a
 * phone: "2 new SmartStart entries" (or "2 new SmartStart" with `compact` for a phone's one line),
 * what needs attention when the last read failed, and whether there's anything to show.
 */
export function zwaveJsServerSummaryParts(
  s: Pick<ZWaveJsServerSummaryResponse, 'newEntries' | 'problem'>,
  { compact = false }: { compact?: boolean } = {}
): {
  text: string | null;
  attention: string | null;
  hasRow: boolean;
} {
  const fresh = s.newEntries ?? 0;
  const text =
    fresh > 0
      ? compact
        ? `${fresh} new SmartStart`
        : plural(fresh, 'new SmartStart entry', 'new SmartStart entries')
      : null;
  const attention = s.problem ? zwaveJsServerProblem(s.problem.code) : null;
  return { text, attention, hasRow: Boolean(text || attention) };
}
