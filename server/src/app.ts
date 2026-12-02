import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { serveStatic } from '@hono/node-server/serve-static';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { Scalar } from '@scalar/hono-api-reference';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { deleteCookie, setCookie } from 'hono/cookie';
import {
  ApiErrorSchema,
  CategorySchema,
  CreateCategorySchema,
  CreateDeviceSchema,
  CreateAreaSchema,
  CreateTagSchema,
  DeviceSchema,
  ExportBundleSchema,
  ImportBundleSchema,
  MetaResponseSchema,
  PairingCodeError,
  PairingCodeInputSchema,
  ParseRequestSchema,
  ParseResponseSchema,
  AreaSchema,
  TagSchema,
  UpdateCategorySchema,
  UpdateDeviceSchema,
  UpdateAreaSchema,
  VaultError,
  buildCodesCsv,
  PullResponseSchema,
  PushRequestSchema,
  PushResponseSchema,
  SyncService,
  lookupIdsFor,
  parsePairingInput,
  ProtocolSchema,
  IMAGE_EXTENSIONS,
  imageType,
  type ParsedPairingCode,
} from '@pairbasket/shared';
import { zipSync } from 'fflate';
import type { AppConfig } from './config.js';
import { openDatabase, type DbHandle } from './db/index.js';
import { createVaultStore } from './db/vaultStore.js';
import {
  FailureLimiter,
  SESSION_COOKIE,
  clientAddress,
  createAuthMiddleware,
  getActiveApiKey,
  hostnameOf,
  isAllowedHost,
  isHttpsRequest,
  issueSessionToken,
  serverProof,
} from './middleware/auth.js';
import { BackupService } from './services/backup.js';
import { DclService } from './services/dcl.js';
import { VaultMirrorService } from './services/mirror.js';
import { DeviceTokenService } from './services/deviceTokens.js';
import { TrashService } from './services/trash.js';
import { UploadsFolder } from './services/uploads.js';

export interface ServerContext {
  config: AppConfig;
  dbHandle: DbHandle;
  mirror: VaultMirrorService;
  backup: BackupService;
  dcl: DclService;
  trash: TrashService;
  app: OpenAPIHono;
  close: () => void;
}

const jsonError = (code: string, message: string, details?: Record<string, unknown>) => ({
  error: {
    code,
    message,
    ...(details ? { details } : {}),
  },
});

const BackupLogSchema = z.object({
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

const SettingsResponseSchema = z.object({
  authMode: z.enum(['none', 'proxy', 'apikey']),
  autoJsonMirror: z.boolean(),
  mirrorLastSyncedAt: z.string().nullable(),
  mirrorExists: z.boolean(),
  dclLookupEnabled: z.boolean(),
  autoBackupCron: z.string(),
  autoBackupRetention: z.number().int(),
  hasApiKey: z.boolean(),
  apiKey: z.string().nullable().optional(),
});

export function createPairBasketServer(config: AppConfig): ServerContext {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.mkdirSync(config.backupsDir, { recursive: true });

  const dbHandle = openDatabase(config.dbPath, { backupsDir: config.backupsDir });
  const { sqlite } = dbHandle;

  // Read persisted toggles if set
  const getSettingBool = (key: string, fallback: boolean): boolean => {
    const row = sqlite.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return fallback;
    return row.value === 'true';
  };

  // The vault.json mirror is set only by AUTO_JSON_MIRROR now. Settings once had a switch that
  // saved an override here, which would otherwise win over the variable with no way left to
  // change it, so any saved override is dropped.
  sqlite.prepare("DELETE FROM settings WHERE key = 'auto_json_mirror'").run();
  const mirrorEnabled = config.autoJsonMirror;
  const dclEnabled = getSettingBool('dcl_lookup_enabled', config.dclLookupEnabled);

  // This vault's id, made once: a phone connecting again (after its key was revoked) checks
  // it's the same vault, and then keeps its unsent changes rather than merging afresh.
  sqlite.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('vault_id', ?)").run(crypto.randomUUID());
  const vaultId = (sqlite.prepare("SELECT value FROM settings WHERE key = 'vault_id'").get() as { value: string })
    .value;

  const mirror = new VaultMirrorService(sqlite, config.mirrorPath, config.appVersion, mirrorEnabled);
  const backup = new BackupService(sqlite, config.backupsDir, config.appVersion, config.autoBackupRetention);
  const dcl = new DclService(sqlite, dclEnabled);
  // Every rule for devices, codes, Trash, merge and lists lives in the shared store, which
  // the mobile app runs too. The routes here translate HTTP to and from it.
  const store = createVaultStore(sqlite);
  // Every photo file is reached through this: random names, and paths checked to stay inside.
  const uploads = new UploadsFolder(config.uploadsDir);
  const trash = new TrashService(store, uploads, config.trashRetentionDays);
  const sync = new SyncService(store, store.db);
  sync.capTombstones(config.syncTombstoneMax);

  /** A merge copies a photo the kept device lacks: copied, not moved, as the other keeps its own. */
  const copyPhoto = (from: string, id: string, kind: 'sticker' | 'device') => {
    const src = uploads.tryFile(from);
    if (!src || !fs.existsSync(src)) return null;
    const filename = uploads.newName(kind, path.extname(from));
    fs.copyFileSync(src, uploads.file(filename));
    return filename;
  };

  const app = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          jsonError('VALIDATION_ERROR', 'Request validation failed', {
            issues: result.error.issues,
          }),
          400
        );
      }
    },
  });

  app.openAPIRegistry.registerComponent('securitySchemes', 'BearerAuth', {
    type: 'http',
    scheme: 'bearer',
  });

  app.onError((err, c) => {
    // A deliberate HTTP error (malformed body, unsupported media type) already carries a
    // client-appropriate status and message, so it passes through rather than becoming a 500.
    if (err instanceof HTTPException) {
      return c.json(jsonError('HTTP_ERROR', err.message), err.status);
    }
    // Something the caller can fix: a duplicate code, a missing device, a bad code.
    if (err instanceof VaultError) {
      return c.json(jsonError(err.code, err.message, err.details), err.status);
    }

    // Anything else is a bug or an infrastructure failure. The detail goes to the log and
    // never into the response: better-sqlite3 and Node messages carry absolute paths, SQL
    // fragments and table names, and under the default AUTH_MODE=none the caller may be
    // entirely unauthenticated. The opaque errorId is what ties a report back to the log line.
    const errorId = crypto.randomUUID();
    console.error(`[PairBasket] Unhandled error ${errorId} on ${c.req.method} ${c.req.path}:`, err);
    return c.json(
      jsonError(
        'INTERNAL_ERROR',
        config.debugErrors && err instanceof Error
          ? err.message
          : 'Unexpected server error. Check the container logs for details.',
        { errorId }
      ),
      500
    );
  });

  // Browser hardening on every response. Framing is limited to PairBasket itself plus any
  // FRAME_ANCESTORS (so a Home Assistant or dashboard iframe can still be allowed), which
  // stops another site from framing the app to trick clicks. nosniff keeps uploads and JSON
  // from ever being read as HTML or script.
  const frameAncestors = ["'self'", ...config.frameAncestors].join(' ');
  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('Content-Security-Policy', `frame-ancestors ${frameAncestors}`);
    c.res.headers.set('Referrer-Policy', 'same-origin');
  });

  // How much a request may send, checked before it's read into memory: photos up to 10 MB
  // (plus the form around them), a whole vault for a restore or an app's sync, and little
  // else. Anything bigger is refused with 413.
  const MB = 1024 * 1024;
  const bodyLimitFor = (method: string, pathname: string) => {
    if (method === 'POST' && /^\/api\/v1\/devices\/[^/]+\/images\/[^/]+$/.test(pathname))
      return { bytes: 11 * MB, what: 'A photo' };
    if (pathname === '/api/v1/import' || pathname === '/api/v1/sync/push')
      return { bytes: 50 * MB, what: 'A restore or sync' };
    return { bytes: 1 * MB, what: 'A request' };
  };
  app.use('/api/*', async (c, next) => {
    const limit = bodyLimitFor(c.req.method, c.req.path);
    return bodyLimit({
      maxSize: limit.bytes,
      onError: (c) =>
        c.json(jsonError('PAYLOAD_TOO_LARGE', `${limit.what} can be at most ${Math.round(limit.bytes / MB)} MB.`), 413),
    })(c, next);
  });

  // DNS-rebinding guard. With AUTH_MODE=none the API is open to anything that can reach it,
  // and a malicious website can use DNS rebinding to reach it from a visitor's browser
  // under the attacker's own domain name. The other modes need a key or proxy login the
  // attacker's page doesn't have, so they don't need this (and keep working under any name).
  if (config.authMode === 'none') {
    app.use('/api/*', async (c, next) => {
      const host = c.req.header('host');
      if (isAllowedHost(host, config.allowedHosts)) {
        await next();
        return;
      }
      const name = hostnameOf(host ?? '');
      return c.json(
        jsonError(
          'HOST_NOT_ALLOWED',
          `PairBasket doesn't answer to "${name}" yet. If that is your own address for it, add ALLOWED_HOSTS=${name} to the container's environment and restart. (This blocks websites that try to reach your vault through DNS rebinding.)`
        ),
        421
      );
    });
  }

  // Healthcheck (unauthenticated)
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/health',
      tags: ['System'],
      security: [],
      summary: 'Health check',
      responses: {
        200: {
          description: 'Service is healthy',
          content: {
            'application/json': {
              schema: z.object({
                status: z.literal('ok'),
                version: z.string(),
                timestamp: z.string(),
              }),
            },
          },
        },
      },
    }),
    (c) => {
      sqlite.prepare('SELECT 1').get();
      return c.json(
        {
          status: 'ok' as const,
          version: config.appVersion,
          timestamp: new Date().toISOString(),
        },
        200
      );
    }
  );

  // OpenAPI 3.1 Spec & Scalar API Reference (unauthenticated for tooling/docs)
  app.doc31('/api/v1/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'PairBasket API',
      version: config.appVersion,
      description:
        'Self-hosted store for Matter, HomeKit and Z-Wave pairing codes. Used by the PairBasket web app and the iPhone and Android app.',
    },
    servers: [{ url: '/', description: 'Current PairBasket instance' }],
    // Every /api/v1 route needs the key (or a session cookie) unless AUTH_MODE=none; the
    // few public routes override this with `security: []`.
    security: [{ BearerAuth: [] }],
  });

  app.get(
    '/api/docs',
    Scalar({
      url: '/api/v1/openapi.json',
      pageTitle: 'PairBasket API Docs',
    })
  );

  // Protect all /api/v1/* endpoints except /api/v1/openapi.json
  // One failure count per client for every way of presenting the key.
  const credentialFailures = new FailureLimiter();
  const deviceTokens = new DeviceTokenService(sqlite);
  const authMiddleware = createAuthMiddleware({
    sqlite,
    authMode: config.authMode,
    envApiKey: config.apiKey,
    trustedProxyIps: config.trustedProxyIps,
    failureLimiter: credentialFailures,
    deviceTokens,
  });
  // The unlock endpoint has to be reachable without credentials — it is how they are obtained.
  const UNAUTHENTICATED_PATHS = new Set(['/api/v1/openapi.json', '/api/v1/auth/session', '/api/v1/auth/proof']);
  app.use('/api/v1/*', async (c, next) => {
    if (UNAUTHENTICATED_PATHS.has(c.req.path) && c.req.method !== 'DELETE') {
      await next();
      return;
    }
    return authMiddleware(c, next);
  });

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
        200: {
          description: 'Session established',
          content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
        },
        401: { description: 'Invalid API key', content: { 'application/json': { schema: ApiErrorSchema } } },
        429: { description: 'Too many failed attempts', content: { 'application/json': { schema: ApiErrorSchema } } },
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
      const ok =
        activeKey !== null &&
        supplied.length === activeKey.length &&
        crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(activeKey));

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
        200: {
          description: 'Session cleared',
          content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
        },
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
        404: { description: 'That phone key was revoked', content: { 'application/json': { schema: ApiErrorSchema } } },
        409: { description: 'No API key is set', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const { nonce, tokenId } = c.req.valid('json');
      if (tokenId) {
        const hash = deviceTokens.secretHash(tokenId);
        if (!hash) {
          return c.json(jsonError('KEY_REVOKED', 'This phone’s key was revoked. Connect it again.'), 404);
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
  const DeviceKeySchema = z.object({
    id: z.string(),
    name: z.string(),
    createdAt: z.string(),
    lastUsedAt: z.string().nullable(),
  });
  /**
   * The id of the phone key a request came with (set by the auth middleware), if it came with
   * one. A phone can't make, see or revoke other keys, change server settings, or download the
   * database copy, which holds the main key.
   */
  const phoneKeyIdOf = (c: Context): string | undefined => c.get('phoneKeyId');
  const fromPhoneKey = (c: Context) => phoneKeyIdOf(c) !== undefined;
  const phoneKeyForbidden = () =>
    jsonError('FORBIDDEN', 'Phone keys are managed in the web app, in Settings › Phones.');

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/auth/devices',
      tags: ['System'],
      summary: 'Make a key for one phone',
      description:
        'Called by the mobile app when it connects, with a pairing code from Settings (which this uses up) or the main API key. The returned `token` is that phone’s own key, so it can be revoked on its own. It is shown only here.',
      request: {
        body: { content: { 'application/json': { schema: z.object({ name: z.string().trim().min(1).max(100) }) } } },
      },
      responses: {
        201: {
          description: 'The new key',
          content: { 'application/json': { schema: DeviceKeySchema.extend({ token: z.string() }) } },
        },
        403: { description: 'Called with a phone key', content: { 'application/json': { schema: ApiErrorSchema } } },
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
        200: { description: 'Connected phones', content: { 'application/json': { schema: z.array(DeviceKeySchema) } } },
        403: { description: 'Called with a phone key', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneKeyForbidden(), 403);
      return c.json(deviceTokens.list(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/auth/devices/{id}',
      tags: ['System'],
      summary: 'Revoke one phone’s key',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: { description: 'Revoked', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
        403: { description: 'Called with a phone key', content: { 'application/json': { schema: ApiErrorSchema } } },
        404: { description: 'No such key', content: { 'application/json': { schema: ApiErrorSchema } } },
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
        'For the QR in Settings › Phones. A phone can trade the `code` for a key of its own (POST /api/v1/auth/devices) once, before `expiresAt`; it opens nothing else.',
      responses: {
        201: {
          description: 'The pairing code',
          content: { 'application/json': { schema: z.object({ code: z.string(), expiresAt: z.string() }) } },
        },
        403: { description: 'Called with a phone key', content: { 'application/json': { schema: ApiErrorSchema } } },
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
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: { description: 'Ended', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
        403: { description: 'Called with a phone key', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      if (fromPhoneKey(c)) return c.json(phoneKeyForbidden(), 403);
      deviceTokens.endPairing(c.req.valid('param').id);
      return c.json({ ok: true as const }, 200);
    }
  );

  // Meta endpoint for lightweight mobile sync checks
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/meta',
      tags: ['System'],
      summary: 'Get metadata for mobile delta sync',
      responses: {
        200: {
          description: 'Metadata',
          content: { 'application/json': { schema: MetaResponseSchema } },
        },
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
        },
        200
      );
    }
  );

  // Stateless parse of any pairing code + DCL enrichment (Matter) + duplicate check
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/parse',
      tags: ['Codes'],
      summary: 'Parse a Matter, HomeKit or Z-Wave pairing code',
      description:
        'Accepts a scanned QR payload (MT:, X-HM://, or a Z-Wave code starting 90) or typed digits. ' +
        'Typed digits are read by length (8 HomeKit, 11/21 Matter, 40 Z-Wave DSK) unless `protocol` says otherwise.',
      request: {
        body: {
          content: { 'application/json': { schema: ParseRequestSchema } },
        },
      },
      responses: {
        200: {
          description: 'Parsed pairing code',
          content: { 'application/json': { schema: ParseResponseSchema } },
        },
        422: {
          description: 'Not a valid pairing code (INVALID_PAIRING_CODE)',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    async (c) => {
      const { payload, protocol } = c.req.valid('json');
      let parsed: ParsedPairingCode;
      try {
        parsed = parsePairingInput(payload, protocol);
      } catch (err) {
        if (err instanceof PairingCodeError) return c.json(invalidCodeError(err), 422);
        throw err;
      }

      const owner = store.findCodeOwner(parsed);
      let dclResult = null;
      let allPayloads: z.infer<typeof ParseResponseSchema>['allPayloads'] = [];
      if (parsed.protocol === 'matter') {
        const vid = parsed.decoded.vendorId ?? null;
        const pid = parsed.decoded.productId ?? null;
        dclResult = vid != null && pid != null ? await dcl.lookup(vid, pid) : null;
        allPayloads = parsed.matterPayloads.map((item) => ({
          qrPayload: item.kind === 'qr' ? item.qrPayload : null,
          manualCode: item.manualCode,
          vendorId: item.vendorId ?? null,
          productId: item.productId ?? null,
          discriminator: item.kind === 'qr' ? item.discriminator : null,
          shortDiscriminator: item.shortDiscriminator,
          passcode: item.passcode,
          serialNumber: item.kind === 'qr' ? (item.serialNumber ?? null) : null,
        }));
      }

      const { inputType, protocol: p, qrPayload, manualCode, decoded } = parsed;
      return c.json(
        {
          inputType,
          code: { protocol: p, qrPayload, manualCode, decoded } as z.infer<typeof ParseResponseSchema>['code'],
          allPayloads,
          dcl: dclResult,
          duplicateDeviceId: owner?.deviceId ?? null,
          duplicateBlocking: owner?.blocking ?? false,
        },
        200
      );
    }
  );

  const invalidCodeError = (err: PairingCodeError) =>
    jsonError('INVALID_PAIRING_CODE', err.message, err.protocol ? { protocol: err.protocol } : undefined);

  /** Live devices only, unless includeDeleted: a trashed device is "not found" to every write path. */
  const getDeviceById = (id: string, opts: { includeDeleted?: boolean } = {}) => store.getDevice(id, opts);

  // List devices
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/devices',
      tags: ['Devices'],
      summary: 'List devices with optional filters and delta sync',
      request: {
        query: z.object({
          updatedSince: z.string().optional(),
          unsorted: z.string().optional(),
          areaId: z.string().optional(),
          categoryId: z.string().optional(),
          tag: z.string().optional(),
          status: z.enum(['active', 'storage', 'retired']).optional(),
          /** Devices with at least one code for this protocol. */
          protocol: ProtocolSchema.optional(),
          q: z.string().optional(),
        }),
      },
      responses: {
        200: {
          description: 'List of devices',
          content: { 'application/json': { schema: z.array(DeviceSchema) } },
        },
      },
    }),
    (c) => {
      const query = c.req.valid('query');
      const devices = store.listDevices({
        updatedSince: query.updatedSince,
        unsorted: query.unsorted === 'true',
        areaId: query.areaId,
        categoryId: query.categoryId,
        tag: query.tag,
        status: query.status,
        protocol: query.protocol,
        q: query.q,
      });
      return c.json(devices, 200);
    }
  );

  // Create device
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices',
      tags: ['Devices'],
      summary: 'Create a device with one or more pairing codes',
      request: {
        body: { content: { 'application/json': { schema: CreateDeviceSchema } } },
      },
      responses: {
        201: {
          description: 'Created device',
          content: { 'application/json': { schema: DeviceSchema } },
        },
        409: {
          description: 'Duplicate pairing code',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
        422: {
          description: 'A code is not valid (INVALID_PAIRING_CODE), or an area/category no longer exists',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      // The maker and model come from the DCL when they weren't typed and the codes say who made it.
      const ids = lookupIdsFor(body.codes);
      const lookup =
        ids && (!body.manufacturer?.trim() || !body.model?.trim())
          ? await dcl.lookup(ids.vendorId, ids.productId)
          : null;
      const device = store.createDevice(body, { lookup });
      mirror.schedule();
      return c.json(device, 201);
    }
  );

  // Get single device
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/devices/{id}',
      tags: ['Devices'],
      summary: 'Get a single device by ID',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: { description: 'Device found', content: { 'application/json': { schema: DeviceSchema } } },
        404: { description: 'Not found', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const device = getDeviceById(id);
      if (!device) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);
      return c.json(device, 200);
    }
  );

  // Update device
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/devices/{id}',
      tags: ['Devices'],
      summary: 'Update device metadata, area, category, tags, or notes',
      request: {
        params: z.object({ id: z.string() }),
        body: { content: { 'application/json': { schema: UpdateDeviceSchema } } },
      },
      responses: {
        200: { description: 'Updated device', content: { 'application/json': { schema: DeviceSchema } } },
        404: { description: 'Not found', content: { 'application/json': { schema: ApiErrorSchema } } },
        409: {
          description: 'Another device already has this pairing code',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
        422: { description: 'Invalid payload', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const device = store.updateDevice(id, c.req.valid('json'));
      mirror.schedule();
      return c.json(device, 200);
    }
  );

  // Add one code to a device (the Re-pair view's "Add a code")
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices/{id}/codes',
      tags: ['Codes'],
      summary: 'Add a pairing code to a device',
      request: {
        params: z.object({ id: z.string() }),
        body: { content: { 'application/json': { schema: PairingCodeInputSchema } } },
      },
      responses: {
        201: {
          description: 'The device, with the new code last',
          content: { 'application/json': { schema: DeviceSchema } },
        },
        404: { description: 'Not found', content: { 'application/json': { schema: ApiErrorSchema } } },
        409: {
          description: 'Another device (or this one) already has this code',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
        422: {
          description: 'Not a valid pairing code, or the device already has the maximum number of codes',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const device = store.addCode(id, c.req.valid('json'));
      mirror.schedule();
      return c.json(device, 201);
    }
  );

  // Remove one code from a device
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/devices/{id}/codes/{codeId}',
      tags: ['Codes'],
      summary: 'Remove a pairing code from a device',
      description:
        'A device keeps at least one code: removing the last one is refused (LAST_CODE). Delete the device instead.',
      request: { params: z.object({ id: z.string(), codeId: z.string() }) },
      responses: {
        200: { description: 'The device without that code', content: { 'application/json': { schema: DeviceSchema } } },
        404: { description: 'Device or code not found', content: { 'application/json': { schema: ApiErrorSchema } } },
        422: {
          description: "That is the device's only code",
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    (c) => {
      const { id, codeId } = c.req.valid('param');
      const device = store.removeCode(id, codeId);
      mirror.schedule();
      return c.json(device, 200);
    }
  );

  // Delete device
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/devices/{id}',
      tags: ['Devices'],
      summary: 'Move a device to Trash (restorable until purged)',
      description:
        'Soft delete: the device and its photos are kept in Trash for TRASH_RETENTION_DAYS, then purged. ' +
        'Use POST /api/v1/trash/{id}/restore to undo, or DELETE /api/v1/trash/{id} to purge immediately.',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: {
          description: 'Moved to Trash',
          content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
        },
        404: { description: 'Not found', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      if (trash.softDelete([id]).length === 0) {
        return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);
      }
      mirror.schedule();
      return c.json({ ok: true as const }, 200);
    }
  );

  // Bulk update devices
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices/bulk',
      tags: ['Devices'],
      summary: 'Bulk update area, category, status, or append tags on multiple devices',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                ids: z.array(z.string()).min(1),
                areaId: z.string().nullable().optional(),
                categoryId: z.string().nullable().optional(),
                status: z.enum(['active', 'storage', 'retired']).optional(),
                addTags: z.array(z.string().trim().min(1).max(60)).optional(),
              }),
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated count',
          content: { 'application/json': { schema: z.object({ updated: z.number().int() }) } },
        },
        422: {
          description: 'Referenced area or category does not exist',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    (c) => {
      const { ids, ...changes } = c.req.valid('json');
      const updated = store.bulkUpdate(ids, changes);
      if (updated > 0) {
        mirror.schedule();
      }
      return c.json({ updated }, 200);
    }
  );

  // Bulk delete devices
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices/bulk-delete',
      tags: ['Devices'],
      summary: 'Move multiple devices to Trash (restorable until purged)',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                ids: z.array(z.string()).min(1),
              }),
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Deleted count',
          content: { 'application/json': { schema: z.object({ deleted: z.number().int() }) } },
        },
      },
    }),
    (c) => {
      const { ids } = c.req.valid('json');
      const deleted = trash.softDelete(ids).length;
      if (deleted > 0) {
        mirror.schedule();
      }
      return c.json({ deleted }, 200);
    }
  );

  // Merge: one device with every sticker's code (e.g. a device scanned twice while scanning several)
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices/merge',
      tags: ['Devices'],
      summary: 'Merge devices into one, keeping every code',
      description:
        "Moves the other devices' codes onto `targetId`, fills its empty fields from them, combines notes and " +
        'tags, copies a photo it lacks, then moves the other devices to Trash as a backup.',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                targetId: z.string().min(1),
                sourceIds: z.array(z.string().min(1)).min(1).max(20),
              }),
            },
          },
        },
      },
      responses: {
        200: { description: 'The merged device', content: { 'application/json': { schema: DeviceSchema } } },
        404: { description: 'A device was not found', content: { 'application/json': { schema: ApiErrorSchema } } },
        422: {
          description: 'Nothing to merge, or more codes than a device can hold (TOO_MANY_CODES)',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    (c) => {
      const { targetId, sourceIds } = c.req.valid('json');
      const merged = store.mergeDevices(targetId, sourceIds, copyPhoto);
      mirror.schedule();
      return c.json(merged, 200);
    }
  );

  // Sync, for clients that keep their own copy of the vault (the mobile app)
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/sync/pull',
      tags: ['Sync'],
      summary: 'Changes after a cursor',
      description:
        'Every device, area, category and tag changed after `since`, and the ones deleted for good (tombstones), ' +
        'oldest first. Save `nextSeq` and pull again from it while `hasMore`. Start with `since=0`. When ' +
        '`resetRequired` is true, deletions newer than the cursor were dropped: pull again from 0, keeping any ' +
        'changes not yet pushed.',
      request: {
        query: z.object({
          since: z.coerce.number().int().min(0).optional().default(0),
          limit: z.coerce.number().int().min(1).max(1000).optional().default(500),
        }),
      },
      responses: {
        200: { description: 'A page of changes', content: { 'application/json': { schema: PullResponseSchema } } },
      },
    }),
    (c) => {
      const { since, limit } = c.req.valid('query');
      return c.json(sync.pull(since, limit), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/sync/push',
      tags: ['Sync'],
      summary: "Apply a client's changes",
      description:
        'Applies operations in order, each on its own, and answers each: `applied`; `merged` into the existing ' +
        'record whose id is returned (the same pairing code saved elsewhere, or a name already in use; later ops ' +
        'in the push use that id); `gone` (deleted for good); or `invalid` with a code and message. An op id ' +
        'already handled for this `clientId` gets its first answer again, so a push can be retried safely. ' +
        '`dryRun=true` answers without saving anything.',
      request: {
        query: z.object({ dryRun: z.enum(['true', 'false']).optional().default('false') }),
        body: { content: { 'application/json': { schema: PushRequestSchema } } },
      },
      responses: {
        200: {
          description: 'One result per operation',
          content: { 'application/json': { schema: PushResponseSchema } },
        },
      },
    }),
    async (c) => {
      const dryRun = c.req.valid('query').dryRun === 'true';
      const { results, purged } = sync.push(c.req.valid('json'), { dryRun, copyPhoto });
      if (!dryRun) {
        // Files go after the rows, as with Trash: a crash leaves an orphaned photo, never a
        // device pointing at a missing file.
        for (const row of purged) {
          for (const rel of [row.sticker, row.device]) {
            await uploads.remove(rel);
          }
        }
        if (results.some((r) => r.status === 'applied' || r.status === 'merged')) mirror.schedule();
        sync.capTombstones(config.syncTombstoneMax);
      }
      return c.json({ results, dryRun }, 200);
    }
  );

  // Trash (soft-deleted devices): list, restore, purge
  const TrashedDeviceSchema = DeviceSchema.extend({
    deletedAt: z.string(),
    purgeAt: z.string().describe('When this device will be permanently removed'),
  });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/trash',
      tags: ['Trash'],
      summary: 'List devices in Trash, most recently deleted first',
      responses: {
        200: {
          description: 'Trashed devices',
          content: { 'application/json': { schema: z.array(TrashedDeviceSchema) } },
        },
      },
    }),
    (c) => {
      const items = store.listTrash().map((d) => ({
        ...d,
        deletedAt: d.deletedAt!,
        purgeAt: trash.purgeAt(d.deletedAt!),
      }));
      return c.json(items, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/trash/{id}/restore',
      tags: ['Trash'],
      summary: 'Restore a device from Trash',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: { description: 'Restored device', content: { 'application/json': { schema: DeviceSchema } } },
        404: { description: 'Not in Trash', content: { 'application/json': { schema: ApiErrorSchema } } },
        409: {
          description: 'A live device already uses this pairing code',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const result = trash.restore(id);
      if (!result.ok) {
        if (result.reason === 'duplicate') {
          return c.json(
            jsonError(
              'DUPLICATE_PAYLOAD',
              'Another device already uses this pairing code, so this one cannot be restored. Delete or edit that device first.',
              { existingDeviceId: result.existingDeviceId }
            ),
            409
          );
        }
        return c.json(jsonError('NOT_FOUND', 'Device is not in Trash'), 404);
      }
      mirror.schedule();
      return c.json(getDeviceById(id)!, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/trash/restore',
      tags: ['Trash'],
      summary: 'Restore several devices from Trash (e.g. undo a bulk delete)',
      request: {
        body: {
          content: { 'application/json': { schema: z.object({ ids: z.array(z.string()).min(1) }) } },
        },
      },
      responses: {
        200: {
          description: 'Restore outcome',
          content: {
            'application/json': {
              schema: z.object({
                restored: z.array(z.string()),
                conflicts: z.array(z.object({ id: z.string(), existingDeviceId: z.string() })),
              }),
            },
          },
        },
      },
    }),
    (c) => {
      const { ids } = c.req.valid('json');
      const { restored, conflicts } = store.restoreMany(ids);
      if (restored.length > 0) mirror.schedule();
      return c.json({ restored, conflicts }, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/trash/{id}',
      tags: ['Trash'],
      summary: 'Permanently delete one device from Trash, including its photos',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: { description: 'Purged', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
        404: { description: 'Not in Trash', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      if ((await trash.purge([id])) === 0) {
        return c.json(jsonError('NOT_FOUND', 'Device is not in Trash'), 404);
      }
      return c.json({ ok: true as const }, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/trash',
      tags: ['Trash'],
      summary: 'Empty the Trash (permanently delete every trashed device)',
      responses: {
        200: {
          description: 'Purged count',
          content: { 'application/json': { schema: z.object({ purged: z.number().int() }) } },
        },
      },
    }),
    async (c) => {
      const purged = await trash.purge();
      return c.json({ purged }, 200);
    }
  );

  // Device Images (upload / serve with ETag / delete)
  //
  // These three handlers stay plain Hono routes because they take multipart uploads and
  // return raw bytes, which zod request validation adds nothing to. They are still described
  // in the OpenAPI document (MV-13) so generated clients, such as the Phase 2 mobile app's
  // photo cache, can see them.
  const imageParams = z.object({
    id: z.string().openapi({ param: { name: 'id', in: 'path' }, description: 'Device ID' }),
    kind: z.enum(['sticker', 'device']).openapi({
      param: { name: 'kind', in: 'path' },
      description: 'Which photo: the pairing sticker or the device itself',
    }),
  });
  const jsonErr = (description: string) => ({
    description,
    content: { 'application/json': { schema: ApiErrorSchema } },
  });
  app.openAPIRegistry.registerPath({
    method: 'post',
    path: '/api/v1/devices/{id}/images/{kind}',
    tags: ['Images'],
    summary: 'Upload or replace a device photo',
    description:
      "Multipart upload with a single `file` field (PNG, WebP or JPEG, up to 10 MB). Replaces and deletes any previous photo of the same kind, and bumps the device's `updatedAt`.",
    request: {
      params: imageParams,
      body: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: z.object({ file: z.string().openapi({ type: 'string', format: 'binary' }) }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Stored',
        content: {
          'application/json': { schema: z.object({ ok: z.literal(true), path: z.string() }) },
        },
      },
      400: jsonErr('Bad kind, missing file, or file empty or over 10 MB'),
      404: jsonErr('Device not found (or in Trash)'),
    },
  });
  app.openAPIRegistry.registerPath({
    method: 'get',
    path: '/api/v1/devices/{id}/images/{kind}',
    tags: ['Images'],
    summary: 'Download a device photo',
    description:
      'Returns the image bytes with a content-hash `ETag`. Send it back as `If-None-Match` to get a 304 when the photo has not changed. Photos of devices in Trash stay readable until purged.',
    request: {
      params: imageParams,
      headers: z.object({
        'if-none-match': z.string().optional().openapi({ description: 'ETag from an earlier download' }),
      }),
    },
    responses: {
      200: {
        description: 'Image bytes',
        headers: {
          ETag: { description: 'Content hash of the image', schema: { type: 'string' } },
          'Cache-Control': { description: 'private, max-age=3600', schema: { type: 'string' } },
        },
        content: {
          'image/jpeg': { schema: z.string().openapi({ type: 'string', format: 'binary' }) },
          'image/png': { schema: z.string().openapi({ type: 'string', format: 'binary' }) },
          'image/webp': { schema: z.string().openapi({ type: 'string', format: 'binary' }) },
        },
      },
      304: { description: 'Not modified since the ETag given in If-None-Match' },
      400: jsonErr('Bad kind'),
      404: jsonErr('Device has no photo of this kind, or the file is missing'),
    },
  });
  app.openAPIRegistry.registerPath({
    method: 'delete',
    path: '/api/v1/devices/{id}/images/{kind}',
    tags: ['Images'],
    summary: 'Remove a device photo',
    request: { params: imageParams },
    responses: {
      200: {
        description: 'Removed (also when there was no photo)',
        content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
      },
      400: jsonErr('Bad kind'),
      404: jsonErr('Device not found (or in Trash)'),
    },
  });
  app.post('/api/v1/devices/:id/images/:kind', async (c) => {
    const id = c.req.param('id');
    const kind = c.req.param('kind');
    if (kind !== 'sticker' && kind !== 'device') {
      return c.json(jsonError('BAD_REQUEST', 'Image kind must be "sticker" or "device"'), 400);
    }
    const existing = getDeviceById(id);
    if (!existing) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);

    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return c.json(jsonError('BAD_REQUEST', 'Missing "file" field in multipart form-data'), 400);
    }

    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) {
      return c.json(jsonError('BAD_REQUEST', 'Image must be between 1 byte and 10 MB'), 400);
    }
    // The type comes from the file's own bytes, not the name or Content-Type it was sent with.
    const type = imageType(buf);
    if (!type) {
      return c.json(jsonError('UNSUPPORTED_IMAGE', 'Photos must be JPEG, PNG or WebP.'), 415);
    }
    const ext = IMAGE_EXTENSIONS[type];
    // A random name: the device id comes from the client (sync lets an app choose it).
    const filename = uploads.newName(kind, ext);
    await fsp.writeFile(uploads.file(filename), buf);

    const prevPath = store.setPhotoPath(id, kind, filename);
    if (prevPath) {
      await uploads.remove(prevPath);
    }

    mirror.schedule();
    return c.json({ ok: true, path: filename }, 200);
  });

  app.get('/api/v1/devices/:id/images/:kind', async (c) => {
    const id = c.req.param('id');
    const kind = c.req.param('kind');
    if (kind !== 'sticker' && kind !== 'device') {
      return c.json(jsonError('BAD_REQUEST', 'Image kind must be "sticker" or "device"'), 400);
    }
    const existing = getDeviceById(id, { includeDeleted: true });
    const relPath = kind === 'sticker' ? existing?.stickerImagePath : existing?.deviceImagePath;
    if (!existing || !relPath) return c.json(jsonError('NOT_FOUND', 'Image not found'), 404);

    const fullPath = uploads.tryFile(relPath);
    if (!fullPath || !fs.existsSync(fullPath)) return c.json(jsonError('NOT_FOUND', 'Image file missing'), 404);

    const data = await fsp.readFile(fullPath);
    const etag = `"${crypto.createHash('sha1').update(data).digest('hex')}"`;
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304);
    }
    const contentType = relPath.endsWith('.png')
      ? 'image/png'
      : relPath.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';

    return c.body(data, 200, {
      'Content-Type': contentType,
      ETag: etag,
      'Cache-Control': 'private, max-age=3600',
    });
  });

  app.delete('/api/v1/devices/:id/images/:kind', async (c) => {
    const id = c.req.param('id');
    const kind = c.req.param('kind');
    if (kind !== 'sticker' && kind !== 'device') {
      return c.json(jsonError('BAD_REQUEST', 'Image kind must be "sticker" or "device"'), 400);
    }
    const existing = getDeviceById(id);
    if (!existing) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);
    const relPath = store.setPhotoPath(id, kind, null);
    await uploads.remove(relPath);
    mirror.schedule();
    return c.json({ ok: true }, 200);
  });

  // Areas CRUD
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/areas',
      tags: ['Areas'],
      summary: 'List all areas',
      responses: {
        200: { description: 'Areas', content: { 'application/json': { schema: z.array(AreaSchema) } } },
      },
    }),
    (c) => {
      return c.json(store.listAreas(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/areas',
      tags: ['Areas'],
      summary: 'Create an area',
      request: { body: { content: { 'application/json': { schema: CreateAreaSchema } } } },
      responses: {
        201: { description: 'Created area', content: { 'application/json': { schema: AreaSchema } } },
        409: { description: 'Duplicate area', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const area = store.createArea(c.req.valid('json'));
      mirror.schedule();
      return c.json(area, 201);
    }
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/areas/{id}',
      tags: ['Areas'],
      summary: 'Update an area',
      request: {
        params: z.object({ id: z.string() }),
        body: { content: { 'application/json': { schema: UpdateAreaSchema } } },
      },
      responses: {
        200: { description: 'Updated area', content: { 'application/json': { schema: AreaSchema } } },
        404: { description: 'Not found', content: { 'application/json': { schema: ApiErrorSchema } } },
        409: { description: 'Duplicate area', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const updated = store.updateArea(id, c.req.valid('json'));
      mirror.schedule();
      return c.json(updated, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/areas/{id}',
      tags: ['Areas'],
      summary: 'Delete an area',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: { description: 'Deleted', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
      },
    }),
    (c) => {
      store.deleteArea(c.req.valid('param').id);
      mirror.schedule();
      return c.json({ ok: true as const }, 200);
    }
  );

  // Categories CRUD
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/categories',
      tags: ['Categories'],
      summary: 'List all categories',
      responses: {
        200: { description: 'Categories', content: { 'application/json': { schema: z.array(CategorySchema) } } },
      },
    }),
    (c) => {
      return c.json(store.listCategories(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/categories',
      tags: ['Categories'],
      summary: 'Create a category',
      request: { body: { content: { 'application/json': { schema: CreateCategorySchema } } } },
      responses: {
        201: { description: 'Created category', content: { 'application/json': { schema: CategorySchema } } },
        409: { description: 'Duplicate category', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const cat = store.createCategory(c.req.valid('json'));
      mirror.schedule();
      return c.json(cat, 201);
    }
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/categories/{id}',
      tags: ['Categories'],
      summary: 'Update a category',
      request: {
        params: z.object({ id: z.string() }),
        body: { content: { 'application/json': { schema: UpdateCategorySchema } } },
      },
      responses: {
        200: { description: 'Updated category', content: { 'application/json': { schema: CategorySchema } } },
        404: { description: 'Not found', content: { 'application/json': { schema: ApiErrorSchema } } },
        409: { description: 'Duplicate category', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const updated = store.updateCategory(id, c.req.valid('json'));
      mirror.schedule();
      return c.json(updated, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/categories/{id}',
      tags: ['Categories'],
      summary: 'Delete a category',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: { description: 'Deleted', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
      },
    }),
    (c) => {
      store.deleteCategory(c.req.valid('param').id);
      mirror.schedule();
      return c.json({ ok: true as const }, 200);
    }
  );

  // Tags CRUD
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/tags',
      tags: ['Tags'],
      summary: 'List all tags',
      responses: {
        200: { description: 'Tags', content: { 'application/json': { schema: z.array(TagSchema) } } },
      },
    }),
    (c) => {
      return c.json(store.listTags(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/tags',
      tags: ['Tags'],
      summary: 'Create or return an existing tag',
      request: { body: { content: { 'application/json': { schema: CreateTagSchema } } } },
      responses: {
        201: { description: 'Tag', content: { 'application/json': { schema: TagSchema } } },
      },
    }),
    (c) => {
      const tag = store.createTag(c.req.valid('json'));
      mirror.schedule();
      return c.json(tag, 201);
    }
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/tags/{id}',
      tags: ['Tags'],
      summary: 'Rename a tag, merging it into another tag of that name',
      description:
        'Renames the tag. When another tag already has the new name (ignoring case), the two are merged: ' +
        'devices with this tag get that one instead, and this tag is removed. The response is the tag the ' +
        'devices now carry, with `merged` saying which happened.',
      request: {
        params: z.object({ id: z.string() }),
        body: { content: { 'application/json': { schema: CreateTagSchema } } },
      },
      responses: {
        200: {
          description: 'The renamed tag, or the tag it was merged into',
          content: { 'application/json': { schema: TagSchema.extend({ merged: z.boolean() }) } },
        },
        404: { description: 'Not found', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const result = store.renameTag(c.req.valid('param').id, c.req.valid('json'));
      mirror.schedule();
      return c.json(result, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/tags/{id}',
      tags: ['Tags'],
      summary: 'Delete a tag',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: { description: 'Deleted', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
      },
    }),
    (c) => {
      store.deleteTag(c.req.valid('param').id);
      mirror.schedule();
      return c.json({ ok: true as const }, 200);
    }
  );

  // Export (JSON or ZIP). A plain route for the same reason as the image routes: it streams a
  // file download. Documented here so it appears in the OpenAPI document (MV-13).
  app.openAPIRegistry.registerPath({
    method: 'get',
    path: '/api/v1/export',
    tags: ['Backup & Export'],
    summary: 'Download every device as a backup',
    description:
      'Returns every device not in Trash, with areas, categories and tags, as an attachment. `format=json` (default) is the backup bundle accepted by `POST /api/v1/import`; `format=zip` wraps it as `vault.json` together with the photos under `uploads/`; `format=csv` is a spreadsheet with one row per code (Device, Area, Category, Protocol, Code, PIN, QR text, …), for spreadsheets, password managers and scripts. CSV is export-only.',
    request: {
      query: z.object({
        format: z.enum(['json', 'zip', 'csv']).optional().openapi({ description: 'Defaults to json' }),
      }),
    },
    responses: {
      200: {
        description: 'Export file (Content-Disposition: attachment)',
        content: {
          'application/json': { schema: ExportBundleSchema },
          'application/zip': { schema: z.string().openapi({ type: 'string', format: 'binary' }) },
          'text/csv': { schema: z.string().openapi({ type: 'string' }) },
        },
      },
    },
  });
  app.get('/api/v1/export', async (c) => {
    const requested = c.req.query('format');
    const format = requested === 'zip' || requested === 'csv' ? requested : 'json';
    const bundle = store.exportBundle(config.appVersion);
    const dateSlug = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      return c.body(buildCodesCsv(bundle), 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="pairbasket-codes-${dateSlug}.csv"`,
      });
    }

    const jsonBytes = new TextEncoder().encode(JSON.stringify(bundle, null, 2) + '\n');

    if (format === 'json') {
      return c.body(jsonBytes, 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="pairbasket-export-${dateSlug}.json"`,
      });
    }

    const entries: Record<string, Uint8Array> = {
      'vault.json': jsonBytes,
    };

    const imageRows = sqlite
      .prepare(
        'SELECT sticker_image_path AS sticker, device_image_path AS device FROM devices WHERE deleted_at IS NULL AND (sticker_image_path IS NOT NULL OR device_image_path IS NOT NULL)'
      )
      .all() as { sticker: string | null; device: string | null }[];

    for (const row of imageRows) {
      for (const rel of [row.sticker, row.device]) {
        if (!rel) continue;
        const imgPath = uploads.tryFile(rel);
        if (imgPath && fs.existsSync(imgPath)) {
          entries[`uploads/${path.basename(rel)}`] = new Uint8Array(await fsp.readFile(imgPath));
        }
      }
    }

    const zipped = zipSync(entries, { level: 6 });
    return c.body(Buffer.from(zipped), 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="pairbasket-export-${dateSlug}.zip"`,
    });
  });

  // Import (with dry-run preview & deduplication)
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/import',
      tags: ['Backup & Export'],
      summary: 'Import a PairBasket JSON export bundle',
      description:
        'Accepts current exports (schemaVersion 2) and older ones (schemaVersion 1, one Matter code per device).',
      request: {
        query: z.object({
          dryRun: z.enum(['true', 'false']).optional().default('false'),
          strategy: z.enum(['skip', 'overwrite']).optional().default('skip'),
        }),
        body: { content: { 'application/json': { schema: ImportBundleSchema } } },
      },
      responses: {
        200: {
          description: 'Import summary',
          content: {
            'application/json': {
              schema: z.object({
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
              }),
            },
          },
        },
      },
    }),
    (c) => {
      const { dryRun, strategy } = c.req.valid('query');
      const bundle = c.req.valid('json');
      const summary = store.importBundle(bundle, {
        dryRun: dryRun === 'true',
        strategy,
      });
      if (dryRun !== 'true') {
        mirror.schedule();
      }
      return c.json(summary, 200);
    }
  );

  // Backups
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/backups',
      tags: ['Backup & Export'],
      summary: 'List recent SQLite + JSON snapshots',
      responses: {
        200: {
          description: 'Backup logs',
          content: { 'application/json': { schema: z.array(BackupLogSchema) } },
        },
      },
    }),
    (c) => {
      return c.json(backup.listLogs(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/backups/now',
      tags: ['Backup & Export'],
      summary: 'Trigger an immediate WAL-safe SQLite + JSON snapshot',
      responses: {
        200: {
          description: 'Backup result',
          content: { 'application/json': { schema: BackupLogSchema } },
        },
      },
    }),
    async (c) => {
      const log = await backup.runSnapshot('manual');
      return c.json(log, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/backups/{id}/download',
      tags: ['Backup & Export'],
      summary: 'Download a stored SQLite or JSON snapshot by backup log ID',
      request: {
        params: z.object({ id: z.string() }),
        query: z.object({ format: z.enum(['db', 'json']).default('json') }),
      },
      responses: {
        200: { description: 'Snapshot file attachment' },
        403: {
          description: 'The database copy, asked for with a phone key',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
        404: {
          description: 'Snapshot file not found',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { format } = c.req.valid('query');
      // The database copy holds the main API key, so it isn't a phone's to take. The .json
      // backup has only the vault (devices and lists).
      if (format === 'db' && fromPhoneKey(c)) {
        return c.json(
          jsonError('FORBIDDEN', 'The database copy holds the server’s API key, so it downloads only in the web app.'),
          403
        );
      }
      const resolved = backup.resolveSnapshotFile(id, format);
      if (!resolved) {
        return c.json(jsonError('NOT_FOUND', 'Snapshot file not found'), 404);
      }
      // Stream rather than read: a .db snapshot is the largest file the app serves, and a
      // synchronous read would stall every other request (healthcheck included) meanwhile.
      const stat = await fsp.stat(resolved.fullPath);
      const stream = Readable.toWeb(fs.createReadStream(resolved.fullPath)) as ReadableStream<Uint8Array>;
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'application/x-sqlite3',
          'Content-Length': String(stat.size),
          'Content-Disposition': `attachment; filename="${resolved.filename}"`,
        },
      });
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
      // Never echo the key (or a recognizable slice of it) back on a plain read: under
      // AUTH_MODE=none this endpoint answers unauthenticated callers.
      hasApiKey: Boolean(activeKey),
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
        200: { description: 'Settings', content: { 'application/json': { schema: SettingsResponseSchema } } },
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
        200: { description: 'Updated settings', content: { 'application/json': { schema: SettingsResponseSchema } } },
        403: { description: 'Called with a phone key', content: { 'application/json': { schema: ApiErrorSchema } } },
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
        const generated = `mv_${crypto.randomBytes(24).toString('base64url')}`;
        sqlite.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('api_key', ?)").run(generated);
        revealedKey = generated;
      } else if (body.clearApiKey) {
        sqlite.prepare("DELETE FROM settings WHERE key = 'api_key'").run();
        revealedKey = null;
      }

      return c.json(readSettingsPayload(revealedKey), 200);
    }
  );

  // Serve built React SPA if present
  if (fs.existsSync(config.webDistDir)) {
    app.use('/*', serveStatic({ root: path.relative(process.cwd(), config.webDistDir) || '.' }));
    app.get('*', async (c) => {
      if (c.req.path.startsWith('/api')) {
        return c.json(jsonError('NOT_FOUND', 'API endpoint not found'), 404);
      }
      const indexHtml = path.join(config.webDistDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        return c.html(await fsp.readFile(indexHtml, 'utf8'));
      }
      return c.notFound();
    });
  }

  const close = () => {
    backup.stopSchedule();
    trash.stopSchedule();
    mirror.dispose();
    sqlite.close();
  };

  return { config, dbHandle, mirror, backup, dcl, trash, app, close };
}
