import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRoute, z } from '@hono/zod-openapi';
import { getCookie, setCookie } from 'hono/cookie';
import { MetaResponseSchema, SERVER_FEATURES, SettingsResponseSchema } from '@pairbasket/shared';
import {
  SESSION_COOKIE,
  getActiveApiKey,
  isHttpsRequest,
  isValidSessionToken,
  issueSessionToken,
} from '../middleware/auth.js';
import { jsonError, errorResponse, jsonResponse } from '../http/openapi.js';
import { fromPhoneKey, type App, type RouteContext } from './context.js';

/** The vault's metadata, and the server's settings. */
export function registerSettingsRoutes(app: App, ctx: RouteContext): void {
  const { config, sqlite, store, sync, mirror, dcl, trash, vaultId, homeAssistant, zwaveJsServer } = ctx;

  // Meta endpoint for lightweight mobile sync checks
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/meta',
      tags: ['System'],
      summary: 'Get metadata for mobile delta sync',
      responses: {
        200: jsonResponse('Metadata', MetaResponseSchema),
      },
    }),
    (c) => {
      const stats = store.stats();
      const lastModified = stats.lastModified;

      const httpsReady = config.autoTls && fs.existsSync(config.tlsCertPath) && fs.existsSync(config.tlsKeyPath);

      return c.json(
        {
          lastModified: lastModified ?? new Date(0).toISOString(),
          deviceCount: stats.total,
          unsortedCount: stats.unsorted,
          appVersion: config.appVersion,
          authMode: config.authMode,
          authRequired: config.authMode !== 'none',
          autoJsonMirror: mirror.isEnabled(),
          dclLookupEnabled: dcl.isEnabled(),
          httpsEnabled: httpsReady,
          publicHttpsPort: httpsReady ? config.publicHttpsPort : null,
          trashCount: stats.trashed,
          trashRetentionDays: trash.retentionDays,
          syncSeq: sync.currentSeq(),
          vaultId,
          features: [...SERVER_FEATURES],
        },
        200
      );
    }
  );

  // Settings & Mobile API key management
  const readSettingsPayload = (revealedApiKey?: string | null) => {
    const activeKey = getActiveApiKey(sqlite, config.apiKey);
    return {
      authMode: config.authMode,
      autoJsonMirror: mirror.isEnabled(),
      mirrorLastSyncedAt: mirror.getLastSyncedAt(),
      mirrorExists: mirror.exists(),
      dclLookupEnabled: dcl.isEnabled(),
      autoBackupCron: config.autoBackupCron,
      autoBackupRetention: config.autoBackupRetention,
      frameAncestors: config.frameAncestors,
      // Never echo the key (or a recognizable slice of it) back on a plain read: under
      // AUTH_MODE=none this endpoint answers unauthenticated callers.
      hasApiKey: Boolean(activeKey),
      homeAssistant: homeAssistant.settings.status(),
      zwaveJsServer: zwaveJsServer.settings.status(),
      ...(revealedApiKey !== undefined ? { apiKey: revealedApiKey } : {}),
    };
  };

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/settings',
      tags: ['System'],
      summary: 'Read runtime settings',
      responses: {
        200: jsonResponse('Settings', SettingsResponseSchema),
      },
    }),
    (c) => c.json(readSettingsPayload(), 200)
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/settings',
      tags: ['System'],
      summary: 'Turn the maker/model lookup on or off, or rotate the Mobile API key',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                dclLookupEnabled: z.boolean().optional(),
                rotateApiKey: z.boolean().optional(),
                clearApiKey: z.boolean().optional(),
              }),
            },
          },
        },
      },
      responses: {
        200: jsonResponse('Updated settings', SettingsResponseSchema),
        403: errorResponse('Called with a phone key'),
      },
    }),
    async (c) => {
      // The main key and server settings are the web app's: a phone's key, which can be
      // revoked on its own, must not be able to rotate, read or clear the key behind it.
      if (fromPhoneKey(c)) {
        return c.json(jsonError('FORBIDDEN', 'Server settings change only in the web app.'), 403);
      }
      const body = c.req.valid('json');
      let revealedKey: string | null | undefined;

      if (body.dclLookupEnabled !== undefined) {
        sqlite
          .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('dcl_lookup_enabled', ?)")
          .run(String(body.dclLookupEnabled));
        dcl.setEnabled(body.dclLookupEnabled);
      }

      if (body.rotateApiKey) {
        const previousKey = getActiveApiKey(sqlite, config.apiKey);
        const hadSession = isValidSessionToken(getCookie(c, SESSION_COOKIE), previousKey);
        const generated = `pb_${crypto.randomBytes(24).toString('base64url')}`;
        sqlite.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('api_key', ?)").run(generated);
        revealedKey = generated;
        if (hadSession) {
          setCookie(c, SESSION_COOKIE, issueSessionToken(generated), {
            httpOnly: true,
            sameSite: 'Strict',
            path: '/',
            maxAge: 30 * 24 * 60 * 60,
            secure: isHttpsRequest(c, config.trustedProxyIps),
          });
        }
      } else if (body.clearApiKey) {
        sqlite.prepare("DELETE FROM settings WHERE key = 'api_key'").run();
        revealedKey = null;
      }

      return c.json(readSettingsPayload(revealedKey), 200);
    }
  );
}
