import { createRoute, z } from '@hono/zod-openapi';
import {
  HOME_ASSISTANT_SOURCE,
  HomeAssistantConnectionSchema,
  HomeAssistantDevicesResponseSchema,
  HomeAssistantIgnoredRequestSchema,
  HomeAssistantLinksRequestSchema,
  HomeAssistantLinksResultSchema,
  HomeAssistantStatusSchema,
  HomeAssistantSummaryResponseSchema,
  HomeAssistantTestRequestSchema,
  HomeAssistantTestResultSchema,
  VaultError,
  homeAssistantSummary,
  normalizeHomeAssistantUrl,
  type HomeAssistantDevice,
  type HomeAssistantLinksResult,
} from '@pairbasket/shared';
import { errorResponse, jsonBody, jsonError, jsonResponse } from '../http/openapi.js';
import { HomeAssistantError, readHomeAssistantDevices } from '../services/homeAssistant.js';
import { ConnectionLimiter } from '../services/webSocketClient.js';
import { fromPhoneKey, type App, type RouteContext } from './context.js';

const BASE = '/api/v1/integrations/home-assistant';
const phoneForbidden = () => jsonError('FORBIDDEN', 'Home Assistant is set up in the web app.');
const notSetUp = () =>
  jsonError('HA_NOT_SET_UP', 'Connect to Home Assistant first, in Settings › Integrations › Home Assistant.');
const tokenRequired = () => jsonError('HA_TOKEN_REQUIRED', 'Paste a long-lived access token from Home Assistant.');
const busy = () =>
  jsonError('HA_BUSY', 'PairBasket is already talking to Home Assistant a lot. Wait a minute, then try again.');

class BusyError extends Error {}

/**
 * The connection to Home Assistant (Settings › Integrations › Home Assistant), its device list,
 * and linking devices to it in bulk (the matching screen). Home Assistant is only asked when one
 * of these is called: there's no connection kept open.
 */
export function registerHomeAssistantRoutes(app: App, ctx: RouteContext): void {
  const { store, homeAssistant } = ctx;
  const { settings, webSocket } = homeAssistant;
  const limiter = homeAssistant.limiter ?? new ConnectionLimiter();

  /**
   * The token to use with `url`: the one sent, else the saved one, but only for the saved address,
   * so changing the address can't send the saved token somewhere new.
   */
  const tokenFor = (url: string, sent: string | undefined) => {
    if (sent) return sent;
    const saved = settings.read();
    return saved.url === url ? saved.token : null;
  };

  /**
   * Home Assistant's devices from the server's saved copy, read again when it's old (or when
   * `refresh`), one connection at a time however many ask.
   */
  const cachedDevices = (connection: NonNullable<ReturnType<typeof settings.connection>>, refresh: boolean) =>
    ctx.integrationCache.getOrFetch(
      'home-assistant',
      async () => {
        const release = limiter.acquire();
        if (!release) throw new BusyError();
        try {
          return await readHomeAssistantDevices(connection, { webSocket });
        } finally {
          release();
        }
      },
      { refresh }
    );

  app.openapi(
    createRoute({
      method: 'put',
      path: BASE,
      tags: ['Integrations'],
      summary: 'Save the connection to Home Assistant',
      description:
        'The address of Home Assistant and a long-lived access token (made in Home Assistant under your profile › Security). The address is kept as its origin, so a page address works. A blank token keeps the saved one when the address is the same. The token is never sent back.',
      request: { body: jsonBody(HomeAssistantConnectionSchema) },
      responses: {
        200: jsonResponse('The saved connection', HomeAssistantStatusSchema),
        400: errorResponse('No token, and none saved for that address'),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      const body = c.req.valid('json');
      const url = normalizeHomeAssistantUrl(body.url)!;
      const token = tokenFor(url, body.token);
      if (!token) return c.json(tokenRequired(), 400);
      settings.save(url, token);
      ctx.integrationCache.clear('home-assistant');
      return c.json(settings.status(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: BASE,
      tags: ['Integrations'],
      summary: 'Remove the connection to Home Assistant',
      description: 'Forgets the address and token. Devices stay linked to their Home Assistant devices.',
      responses: {
        200: jsonResponse('The connection, now empty', HomeAssistantStatusSchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      settings.clear();
      ctx.integrationCache.clear('home-assistant');
      return c.json(settings.status(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: `${BASE}/ignored`,
      tags: ['Integrations'],
      summary: 'Ignore Home Assistant devices, or stop ignoring them',
      description:
        'Sets Home Assistant devices aside on the matching screen (`add`), or takes them back (`remove`), by their Home Assistant device ids. Ignored devices aren’t suggested, aren’t counted, and are listed apart. The list is kept on the server, outlasts Disconnect, and is in backups and exports (`homeAssistantIgnored`). Answers with the connection, the list included.',
      request: { body: jsonBody(HomeAssistantIgnoredRequestSchema) },
      responses: {
        200: jsonResponse('The connection, with the ignore list as it now is', HomeAssistantStatusSchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      const { add, remove } = c.req.valid('json');
      settings.updateIgnored(add, remove);
      ctx.mirror.schedule();
      return c.json(settings.status(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: `${BASE}/test`,
      tags: ['Integrations'],
      summary: 'Test a connection to Home Assistant',
      description:
        'Connects with the address and token sent, or the saved ones, and answers with Home Assistant’s version and how many devices it has. Nothing is saved. A failure is a 502 with a message saying what to check: `HA_UNREACHABLE` for any address that doesn’t answer as Home Assistant (refused, silent or something else), and once it has, `HA_AUTH_FAILED`, `HA_TIMEOUT` or `HA_ERROR`. Connections to Home Assistant are limited to 2 at once and 20 a minute; past that, 429 `HA_BUSY`.',
      request: { body: jsonBody(HomeAssistantTestRequestSchema) },
      responses: {
        200: jsonResponse('Connected', HomeAssistantTestResultSchema),
        400: errorResponse('No address or token, sent or saved'),
        403: errorResponse('Called with a phone key'),
        429: errorResponse('Too many connections to Home Assistant at once, or this minute (HA_BUSY)'),
        502: errorResponse('Home Assistant couldn’t be reached, refused the token, or didn’t answer in time'),
      },
    }),
    async (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      const body = c.req.valid('json');
      const url = body.url ? normalizeHomeAssistantUrl(body.url)! : settings.read().url;
      if (!url) return c.json(notSetUp(), 400);
      const token = tokenFor(url, body.token);
      if (!token) return c.json(tokenRequired(), 400);
      const release = limiter.acquire();
      if (!release) return c.json(busy(), 429);
      try {
        const { version, devices } = await readHomeAssistantDevices(
          { url, token },
          { webSocket, includeSmartStart: false }
        );
        return c.json({ version, deviceCount: devices.length }, 200);
      } catch (err) {
        if (err instanceof HomeAssistantError) return c.json(jsonError(err.code, err.message), 502);
        throw err;
      } finally {
        release();
      }
    }
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: `${BASE}/devices`,
      tags: ['Integrations'],
      summary: 'List Home Assistant’s devices',
      description:
        'Home Assistant’s device registry, read from the server cache or live when refreshed (`?refresh=1`): each device’s id, name (the one given in Home Assistant first), area, manufacturer, model, serial number and integration. Service entries (such as add-ons and cloud services) and disabled devices are left out. A Z-Wave device on Z-Wave JS’s SmartStart list also has its DSK (`zwaveDsk`), read with the same token: Home Assistant lets only an administrator read that list. `smartStart` says whether it was read, and how many codes it had.',
      request: {
        query: z.object({ refresh: z.enum(['1', 'true']).optional() }),
      },
      responses: {
        200: jsonResponse('Home Assistant’s devices', HomeAssistantDevicesResponseSchema),
        403: errorResponse('Called with a phone key'),
        409: errorResponse('No connection to Home Assistant is set up'),
        429: errorResponse('Too many connections to Home Assistant at once, or this minute (HA_BUSY)'),
        502: errorResponse('Home Assistant couldn’t be reached, refused the token, or didn’t answer in time'),
      },
    }),
    async (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      const connection = settings.connection();
      if (!connection) return c.json(notSetUp(), 409);
      const { refresh } = c.req.valid('query');
      try {
        const { payload, fetchedAt } = await cachedDevices(connection, Boolean(refresh));
        return c.json(
          {
            url: connection.url,
            version: payload.version,
            devices: payload.devices,
            smartStart: payload.smartStart,
            fetchedAt,
          },
          200
        );
      } catch (err) {
        if (err instanceof BusyError) return c.json(busy(), 429);
        if (err instanceof HomeAssistantError) return c.json(jsonError(err.code, err.message), 502);
        throw err;
      }
    }
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: `${BASE}/summary`,
      tags: ['Integrations'],
      summary: 'How linking to Home Assistant stands, in numbers',
      description:
        'For the dashboard strip, on the web and on a phone (phone keys may read it: it holds no codes or names). How many devices there are and how many are linked, and from the server’s saved copy of Home Assistant’s devices, how many unlinked ones have a clear match (`suggested`), how many Z-Wave SmartStart codes no device is linked to (`zwaveCodes`), and how many links point at a device Home Assistant no longer has (`needsRepair`). Those three are null when Home Assistant’s devices couldn’t be read. Not connected: `connected` is false.',
      responses: {
        200: jsonResponse('Linking to Home Assistant, in numbers', HomeAssistantSummaryResponseSchema),
      },
    }),
    async (c) => {
      const devices = store.listDevices({});
      const connection = settings.connection();
      let haDevices: HomeAssistantDevice[] | null = null;
      let fetchedAt: string | null = null;
      if (connection) {
        try {
          const cached = await cachedDevices(connection, false);
          haDevices = cached.payload.devices;
          fetchedAt = cached.fetchedAt;
        } catch (err) {
          // Unreachable, busy or refusing: the local counts still stand.
          if (!(err instanceof BusyError || err instanceof HomeAssistantError)) throw err;
        }
      }
      const summary = homeAssistantSummary(devices, haDevices, store.listAreas(), new Set(settings.status().ignored));
      return c.json({ connected: connection !== null, ...summary, fetchedAt }, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: `${BASE}/links`,
      tags: ['Integrations'],
      summary: 'Link devices to their Home Assistant devices',
      description:
        'Links each device to a Home Assistant device id, replacing the Home Assistant id it had. Its ids from other systems stay. A link another device has is reported as `taken`, with that device’s id; a device that isn’t there (or is in Trash) as `missing`. The rest are saved together. Home Assistant isn’t asked: the ids aren’t checked against it.',
      request: { body: jsonBody(HomeAssistantLinksRequestSchema) },
      responses: {
        200: jsonResponse('What happened to each link', HomeAssistantLinksResultSchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneForbidden(), 403);
      const { links } = c.req.valid('json');
      const results: HomeAssistantLinksResult['results'] = [];
      store.db.transaction(() => {
        for (const { deviceId, haDeviceId } of links) {
          const result = { deviceId, haDeviceId, existingDeviceId: null as string | null };
          if (!store.getDevice(deviceId)) {
            results.push({ ...result, outcome: 'missing' });
            continue;
          }
          try {
            store.updateDevice(deviceId, { external: [{ source: HOME_ASSISTANT_SOURCE, id: haDeviceId }] });
            results.push({ ...result, outcome: 'linked' });
          } catch (err) {
            if (!(err instanceof VaultError) || err.code !== 'EXTERNAL_ID_TAKEN') throw err;
            const existing = err.details?.existingDeviceId;
            results.push({
              ...result,
              outcome: 'taken',
              existingDeviceId: typeof existing === 'string' ? existing : null,
            });
          }
        }
      });
      return c.json({ linked: results.filter((r) => r.outcome === 'linked').length, results }, 200);
    }
  );
}
