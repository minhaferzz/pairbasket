import { createRoute } from '@hono/zod-openapi';
import {
  ZWaveJsServerConnectionSchema,
  ZWaveJsServerEntriesRequestSchema,
  ZWaveJsServerEntriesResponseSchema,
  ZWaveJsServerStatusSchema,
  ZWaveJsServerSummaryResponseSchema,
  type ZWaveJsServerEntriesResponse,
  normalizeZWaveJsServerUrl,
} from '@pairbasket/shared';
import { errorResponse, jsonBody, jsonError, jsonResponse } from '../http/openapi.js';
import { ConnectionLimiter } from '../services/webSocketClient.js';
import { ZWaveJsServerError, readZWaveJsServerEntries } from '../services/zwaveJsServer.js';
import { fromPhoneKey, type App, type RouteContext } from './context.js';

const BASE = '/api/v1/integrations/zwave-js-server';
const phoneForbidden = () => jsonError('FORBIDDEN', 'Z-Wave JS UI is set up in the web app.');
const notSetUp = () =>
  jsonError('ZWJS_NOT_SET_UP', 'Enter the Z-Wave JS server’s address, such as ws://192.168.1.10:3000.');
const busy = () =>
  jsonError('ZWJS_BUSY', 'PairBasket is already talking to the Z-Wave JS server a lot. Wait a minute, then try again.');

class BusyError extends Error {}

/** The integration cache's key for the saved address's SmartStart list. */
const CACHE_KEY = 'zwave-js-server';

/**
 * The address of a Z-Wave JS server (Settings › Integrations › Z-Wave JS UI), reading its
 * SmartStart list, and how many entries are new, for the dashboard strip. The server is only
 * asked when one of these is called: there's no connection kept open, and no reading on a timer.
 * The saved address's list is kept in the integration cache, read again when it's old (5 minutes)
 * and always when someone reads the list themselves.
 */
export function registerZWaveJsServerRoutes(app: App, ctx: RouteContext): void {
  const { store, config } = ctx;
  const { settings, webSocket } = ctx.zwaveJsServer;
  // Its own limiter, so Home Assistant and the Z-Wave JS server can't starve each other.
  const limiter = ctx.zwaveJsServer.limiter ?? new ConnectionLimiter();

  /**
   * Why the last read of the saved address failed, until one works: for the dashboard, which
   * otherwise answers from the saved copy and wouldn't know. Kept in memory: after a restart it's
   * known again at the next read. Being too busy to connect isn't a failure of the server's.
   */
  let lastProblem: { url: string; code: string; message: string } | null = null;

  /** Reads the list from `url`, within the limiter, noting how a read of the saved address went. */
  const readList = async (url: string): Promise<ZWaveJsServerEntriesResponse> => {
    const release = limiter.acquire();
    if (!release) throw new BusyError();
    try {
      const read = { url, ...(await readZWaveJsServerEntries(url, { webSocket })) };
      if (url === settings.read()) lastProblem = null;
      return read;
    } catch (err) {
      if (err instanceof ZWaveJsServerError && url === settings.read()) {
        lastProblem = { url, code: err.code, message: err.message };
      }
      throw err;
    } finally {
      release();
    }
  };
  const problemFor = (url: string) =>
    lastProblem?.url === url ? { code: lastProblem.code, message: lastProblem.message } : null;

  /** The saved address's list, from the saved copy (or live when old, or when `refresh`). */
  const cachedList = (url: string, refresh: boolean) =>
    ctx.integrationCache.getOrFetch(CACHE_KEY, () => readList(url), { refresh });

  app.openapi(
    createRoute({
      method: 'put',
      path: BASE,
      tags: ['Integrations'],
      summary: 'Save the Z-Wave JS server’s address',
      description:
        'The address of the Z-Wave JS server that Z-Wave JS UI serves when its WS Server is on (`ws://host:3000`). `http://` and `https://` are taken as `ws://` and `wss://`, a bare `host:port` as `ws://`, and a missing port on `ws://` as 3000. Kept as its origin. The server has no login, so no credentials are sent or saved.',
      request: { body: jsonBody(ZWaveJsServerConnectionSchema) },
      responses: {
        200: jsonResponse('The saved address', ZWaveJsServerStatusSchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      settings.save(normalizeZWaveJsServerUrl(c.req.valid('json').url)!);
      ctx.integrationCache.clear(CACHE_KEY);
      lastProblem = null;
      return c.json(settings.status(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: BASE,
      tags: ['Integrations'],
      summary: 'Forget the Z-Wave JS server’s address',
      description: 'Forgets the address. Devices imported from its SmartStart list stay.',
      responses: {
        200: jsonResponse('The address, now empty', ZWaveJsServerStatusSchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      settings.clear();
      ctx.integrationCache.clear(CACHE_KEY);
      lastProblem = null;
      return c.json(settings.status(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: `${BASE}/entries`,
      tags: ['Integrations'],
      summary: 'Read the Z-Wave JS server’s SmartStart list',
      description:
        'Connects to the address sent, or the saved one, and answers with the SmartStart list in the shape `POST /api/v1/import/zwave-js-ui` takes, ready to preview and import. Nothing is imported. A read of the saved address is kept as the server’s copy, for the dashboard count (`/summary`); a read of another address isn’t. Entries without a DSK are left out; each has its name and location when they were set in Z-Wave JS UI, but no manufacturer or model (only Z-Wave JS UI’s Export file has those). No credentials are sent, and only read commands: nothing on the Z-Wave network changes. A failure is a 502 with a message saying what to check: `ZWJS_UNREACHABLE` for any address that doesn’t answer as a Z-Wave JS server (refused, silent or something else), `ZWJS_NOT_READY` while Z-Wave JS is starting, and once it has answered, `ZWJS_TOO_OLD` (before API schema 11), `ZWJS_TIMEOUT` or `ZWJS_ERROR`. Connections are limited to 2 at once and 20 a minute; past that, 429 `ZWJS_BUSY`.',
      request: { body: jsonBody(ZWaveJsServerEntriesRequestSchema) },
      responses: {
        200: jsonResponse('The SmartStart list', ZWaveJsServerEntriesResponseSchema),
        400: errorResponse('No address, sent or saved'),
        403: errorResponse('Called with a phone key'),
        429: errorResponse('Too many connections to the Z-Wave JS server at once, or this minute (ZWJS_BUSY)'),
        502: errorResponse('The Z-Wave JS server couldn’t be reached, wasn’t ready, or didn’t answer in time'),
      },
    }),
    async (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      const body = c.req.valid('json');
      const url = body.url ? normalizeZWaveJsServerUrl(body.url)! : settings.read();
      if (!url) return c.json(notSetUp(), 400);
      try {
        // The saved address's list is read live and kept, so the dashboard's count catches up.
        const read = url === settings.read() ? (await cachedList(url, true)).payload : await readList(url);
        return c.json(read, 200);
      } catch (err) {
        if (err instanceof BusyError) return c.json(busy(), 429);
        if (err instanceof ZWaveJsServerError) return c.json(jsonError(err.code, err.message), 502);
        throw err;
      }
    }
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: `${BASE}/summary`,
      tags: ['Integrations'],
      summary: 'How many SmartStart entries are new',
      description:
        'For the dashboard strip, on the web and on a phone (phone keys may read it: it holds no codes or names). Whether an address is saved, and how many entries on the saved address’s SmartStart list an import would add or bring back from Trash (`newEntries`), from the server’s saved copy of the list, read again when it’s over 5 minutes old (the old copy answers meanwhile). `newEntries` is null when the list couldn’t be read. `problem` says why the last read of the saved address failed (its error code and message, as `POST …/entries` gives them), until a read works; the count may then be from an older copy. Not connected: `connected` is false. Nothing is imported.',
      responses: {
        200: jsonResponse('The SmartStart list, in numbers', ZWaveJsServerSummaryResponseSchema),
      },
    }),
    async (c) => {
      const url = settings.read();
      if (!url) return c.json({ connected: false, newEntries: null, fetchedAt: null, problem: null }, 200);
      try {
        const { payload, fetchedAt } = await cachedList(url, false);
        const preview = store.importZWaveJsUi(payload.entries, { dryRun: true, appVersion: config.appVersion });
        return c.json(
          { connected: true, newEntries: preview.added + preview.restored, fetchedAt, problem: problemFor(url) },
          200
        );
      } catch (err) {
        // Unreachable, busy or starting, with no saved copy: connected, but no count.
        if (!(err instanceof BusyError || err instanceof ZWaveJsServerError)) throw err;
        return c.json({ connected: true, newEntries: null, fetchedAt: null, problem: problemFor(url) }, 200);
      }
    }
  );
}
