import { createRoute, z } from '@hono/zod-openapi';
import { deleteCookie, setCookie } from 'hono/cookie';
import { NewPhoneKeySchema, PairingCodeResponseSchema, PhoneKeySchema } from '@pairbasket/shared';
import {
  SESSION_COOKIE,
  clientAddress,
  getActiveApiKey,
  isHttpsRequest,
  issueSessionToken,
  serverProof,
  timingSafeEquals,
  type FailureLimiter,
} from '../middleware/auth.js';
import { jsonError, errorResponse, jsonResponse, IdParams, OkSchema } from '../http/openapi.js';
import { fromPhoneKey, phoneKeyIdOf, phoneKeyForbidden, type App, type RouteContext } from './context.js';

/** A phone's name: what the app sends when it connects, or what it's renamed to. */
const PhoneNameSchema = z.string().trim().min(1).max(100);

/** Unlocking the web app, the server proof apps check, phones' own keys and pairing codes. */
export function registerAuthRoutes(app: App, ctx: RouteContext, credentialFailures: FailureLimiter): void {
  const { config, sqlite, deviceTokens } = ctx;

  // Exchange the API key for a browser session. Rate-limited per client (behind a trusted
  // proxy, per real client rather than per proxy, so one attacker can't lock everyone out).

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/auth/session',
      tags: ['System'],
      security: [],
      summary: 'Exchange an API key for a browser session cookie',
      request: {
        body: { content: { 'application/json': { schema: z.object({ apiKey: z.string().min(1) }) } } },
      },
      responses: {
        200: jsonResponse('Session established', OkSchema),
        401: errorResponse('Invalid API key'),
        429: errorResponse('Too many failed attempts'),
      },
    }),
    (c) => {
      const client = clientAddress(c, config.trustedProxyIps) ?? 'unknown';
      if (credentialFailures.isBlocked(client)) {
        return c.json(
          jsonError('TOO_MANY_ATTEMPTS', 'Too many failed unlock attempts. Try again in a few minutes.'),
          429
        );
      }

      const activeKey = getActiveApiKey(sqlite, config.apiKey);
      const supplied = c.req.valid('json').apiKey.trim();
      const ok = activeKey !== null && timingSafeEquals(supplied, activeKey);

      if (!ok) {
        credentialFailures.recordFailure(client);
        return c.json(jsonError('UNAUTHORIZED', 'That API key is not correct.'), 401);
      }

      credentialFailures.reset(client);
      setCookie(c, SESSION_COOKIE, issueSessionToken(activeKey), {
        httpOnly: true,
        sameSite: 'Strict',
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
        // Also Secure when a trusted proxy terminated TLS, so the cookie never travels over HTTP.
        secure: isHttpsRequest(c, config.trustedProxyIps),
      });
      return c.json({ ok: true as const }, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/auth/session',
      tags: ['System'],
      summary: 'Clear the browser session cookie',
      responses: {
        200: jsonResponse('Session cleared', OkSchema),
      },
    }),
    (c) => {
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
      return c.json({ ok: true as const }, 200);
    }
  );

  // Lets an app confirm it reached this vault (not some other device at the same address)
  // before it sends the key. Unauthenticated by design; it reveals nothing about the key.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/auth/proof',
      tags: ['System'],
      security: [],
      summary: 'Prove this server holds the API key (HMAC of a client nonce)',
      description:
        'Returns HMAC-SHA256(apiKey, "pairbasket-server-proof:v1:" + nonce) as hex. Clients compare it with their own computation before sending the key. ' +
        'A phone with its own key (`pbd.<tokenId>.<secret>`) or a pairing code (`pbp.<tokenId>.<secret>`) sends its `tokenId`; the HMAC is then keyed with the SHA-256 (hex) of its secret.',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
                tokenId: z.string().max(100).optional(),
              }),
            },
          },
        },
      },
      responses: {
        200: { description: 'Proof', content: { 'application/json': { schema: z.object({ proof: z.string() }) } } },
        404: errorResponse('That phone key was revoked'),
        409: errorResponse('No API key is set'),
      },
    }),
    (c) => {
      const { nonce, tokenId } = c.req.valid('json');
      if (tokenId) {
        const hash = deviceTokens.secretHash(tokenId);
        if (!hash) {
          return c.json(jsonError('KEY_REVOKED', 'This phone or tablet’s key was revoked. Connect it again.'), 404);
        }
        return c.json({ proof: serverProof(hash, nonce) }, 200);
      }
      const activeKey = getActiveApiKey(sqlite, config.apiKey);
      if (!activeKey) {
        return c.json(
          jsonError('NO_API_KEY', 'PairBasket has no API key yet. Generate one in Settings › API key.'),
          409
        );
      }
      return c.json({ proof: serverProof(activeKey, nonce) }, 200);
    }
  );

  // Phones' own keys: made when a phone connects, listed and revoked in Settings.

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/auth/devices',
      tags: ['System'],
      summary: 'Make a key for one phone',
      description:
        'Called by the mobile app when it connects, with a pairing code from Settings (which this uses up) or the main API key. The returned `token` is that phone’s own key, so it can be revoked on its own. It is shown only here.',
      request: {
        body: { content: { 'application/json': { schema: z.object({ name: PhoneNameSchema }) } } },
      },
      responses: {
        201: jsonResponse('The new key', NewPhoneKeySchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneKeyForbidden(), 403);
      return c.json(deviceTokens.create(c.req.valid('json').name), 201);
    }
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/auth/devices',
      tags: ['System'],
      summary: 'Phones with their own key',
      responses: {
        200: jsonResponse('Connected phones', z.array(PhoneKeySchema)),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneKeyForbidden(), 403);
      return c.json(deviceTokens.list(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/auth/devices/{id}',
      tags: ['System'],
      summary: 'Rename a phone',
      description: 'The name shown in Settings › Phones and tablets. It is only a label: the key is unchanged.',
      request: {
        params: IdParams,
        body: { content: { 'application/json': { schema: z.object({ name: PhoneNameSchema }) } } },
      },
      responses: {
        200: jsonResponse('Renamed', PhoneKeySchema),
        403: errorResponse('Called with a phone key'),
        404: errorResponse('No such key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneKeyForbidden(), 403);
      const renamed = deviceTokens.rename(c.req.valid('param').id, c.req.valid('json').name);
      if (!renamed) return c.json(jsonError('NOT_FOUND', 'No such phone key.'), 404);
      return c.json(renamed, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/auth/devices/{id}',
      tags: ['System'],
      summary: 'Revoke one phone’s key',
      request: { params: IdParams },
      responses: {
        200: jsonResponse('Revoked', OkSchema),
        403: errorResponse('Called with a phone key'),
        404: errorResponse('No such key'),
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      // A phone may revoke its own key (connecting, then cancelling), and no other.
      if (fromPhoneKey(c) && phoneKeyIdOf(c) !== id) {
        return c.json(phoneKeyForbidden(), 403);
      }
      if (!deviceTokens.revoke(id)) return c.json(jsonError('NOT_FOUND', 'No such phone key.'), 404);
      return c.json({ ok: true as const }, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/auth/pairing',
      tags: ['System'],
      summary: 'Make a one-time code to connect a phone',
      description:
        'For the QR in Settings › Phones and tablets. A phone or tablet can trade the `code` for a key of its own (POST /api/v1/auth/devices) once, before `expiresAt`; it opens nothing else.',
      responses: {
        201: jsonResponse('The pairing code', PairingCodeResponseSchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneKeyForbidden(), 403);
      return c.json(deviceTokens.createPairing(), 201);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/auth/pairing/{id}',
      tags: ['System'],
      summary: 'End a pairing code before it’s used',
      description:
        'For a QR that was cancelled or closed: the code stops working at once rather than when it expires. The `id` is the middle part of the code. Ending a code that’s used up, expired or unknown is not an error.',
      request: { params: IdParams },
      responses: {
        200: jsonResponse('Ended', OkSchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneKeyForbidden(), 403);
      deviceTokens.endPairing(c.req.valid('param').id);
      return c.json({ ok: true as const }, 200);
    }
  );
}
