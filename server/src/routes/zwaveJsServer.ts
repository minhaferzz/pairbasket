import { createRoute } from '@hono/zod-openapi';
import {
  ZWaveJsServerConnectionSchema,
  ZWaveJsServerEntriesRequestSchema,
  ZWaveJsServerEntriesResponseSchema,
  ZWaveJsServerStatusSchema,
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

/**
 * The address of a Z-Wave JS server (Settings › Integrations › Z-Wave JS UI) and reading its
 * SmartStart list. The server is only asked when the list is read: there's no connection kept
 * open, and nothing is cached, as the list is small and read only when asked for.
 */
export function registerZWaveJsServerRoutes(app: App, ctx: RouteContext): void {
  const { settings, webSocket } = ctx.zwaveJsServer;
  // Its own limiter, so Home Assistant and the Z-Wave JS server can't starve each other.
  const limiter = ctx.zwaveJsServer.limiter ?? new ConnectionLimiter();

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
        'Connects to the address sent, or the saved one, and answers with the SmartStart list in the shape `POST /api/v1/import/zwave-js-ui` takes, ready to preview and import. Nothing is saved or imported. Entries without a DSK are left out; each has its name and location when they were set in Z-Wave JS UI, but no manufacturer or model (only Z-Wave JS UI’s Export file has those). No credentials are sent, and only read commands: nothing on the Z-Wave network changes. A failure is a 502 with a message saying what to check: `ZWJS_UNREACHABLE` for any address that doesn’t answer as a Z-Wave JS server (refused, silent or something else), `ZWJS_NOT_READY` while Z-Wave JS is starting, and once it has answered, `ZWJS_TOO_OLD` (before API schema 11), `ZWJS_TIMEOUT` or `ZWJS_ERROR`. Connections are limited to 2 at once and 20 a minute; past that, 429 `ZWJS_BUSY`.',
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
      const release = limiter.acquire();
      if (!release) return c.json(busy(), 429);
      try {
        const read = await readZWaveJsServerEntries(url, { webSocket });
        return c.json({ url, ...read }, 200);
      } catch (err) {
        if (err instanceof ZWaveJsServerError) return c.json(jsonError(err.code, err.message), 502);
        throw err;
      } finally {
        release();
      }
    }
  );
}
