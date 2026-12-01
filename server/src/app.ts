import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { serveStatic } from '@hono/node-server/serve-static';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { Scalar } from '@scalar/hono-api-reference';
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
  MAX_CODES_PER_DEVICE,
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
  hasProtocol,
  matchesSearch,
  parsePairingInput,
  ProtocolSchema,
  type ParsedPairingCode,
} from '@mattervault/shared';
import { zipSync } from 'fflate';
import type { AppConfig } from './config.js';
import { openDatabase, type DbHandle } from './db/index.js';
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
import {
  findBlockingOwner,
  findCodeOwner,
  insertCodes,
  isDuplicateCodeError,
  matterIdentity,
  parseCodeInputs,
} from './services/codes.js';
import { DEVICE_SELECT_COLUMNS, hydrateDevices } from './services/devices.js';
import { mergeDevices } from './services/merge.js';
import { buildCodesCsv } from './services/csvExport.js';
import { buildExportBundle, importVaultBundle } from './services/exportImport.js';
import { VaultMirrorService } from './services/mirror.js';
import { TrashService } from './services/trash.js';
import { newId } from './utils/id.js';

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

export function createMatterVaultServer(config: AppConfig): ServerContext {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.mkdirSync(config.backupsDir, { recursive: true });

  const dbHandle = openDatabase(config.dbPath, { backupsDir: config.backupsDir });
  const { sqlite } = dbHandle;

  // Read persisted toggles if set
  const getSettingBool = (key: string, fallback: boolean): boolean => {
    const row = sqlite.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row) return fallback;
    return row.value === 'true';
  };

  // The vault.json mirror is set only by AUTO_JSON_MIRROR now. Settings once had a switch that
  // saved an override here, which would otherwise win over the variable with no way left to
  // change it, so any saved override is dropped.
  sqlite.prepare("DELETE FROM settings WHERE key = 'auto_json_mirror'").run();
  const mirrorEnabled = config.autoJsonMirror;
  const dclEnabled = getSettingBool('dcl_lookup_enabled', config.dclLookupEnabled);

  const mirror = new VaultMirrorService(sqlite, config.mirrorPath, config.appVersion, mirrorEnabled);
  const backup = new BackupService(
    sqlite,
    config.backupsDir,
    config.appVersion,
    config.autoBackupRetention
  );
  const dcl = new DclService(sqlite, dclEnabled);
  const trash = new TrashService(sqlite, config.uploadsDir, config.trashRetentionDays);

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

    // Anything else is a bug or an infrastructure failure. The detail goes to the log and
    // never into the response: better-sqlite3 and Node messages carry absolute paths, SQL
    // fragments and table names, and under the default AUTH_MODE=none the caller may be
    // entirely unauthenticated. The opaque errorId is what ties a report back to the log line.
    const errorId = crypto.randomUUID();
    console.error(
      `[MatterVault] Unhandled error ${errorId} on ${c.req.method} ${c.req.path}:`,
      err
    );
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

  // Browser hardening on every response. Framing is limited to MatterVault itself plus any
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
          `MatterVault doesn't answer to "${name}" yet. If that is your own address for it, add ALLOWED_HOSTS=${name} to the container's environment and restart. (This blocks websites that try to reach your vault through DNS rebinding.)`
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
      title: 'MatterVault API',
      version: config.appVersion,
      description:
        'Self-hosted Matter pairing code vault API. Designed for both the web app and Phase 2 native mobile clients.',
    },
    servers: [{ url: '/', description: 'Current MatterVault instance' }],
    // Every /api/v1 route needs the key (or a session cookie) unless AUTH_MODE=none; the
    // few public routes override this with `security: []`.
    security: [{ BearerAuth: [] }],
  });

  app.get(
    '/api/docs',
    Scalar({
      url: '/api/v1/openapi.json',
      pageTitle: 'MatterVault API Docs',
    })
  );

  // Protect all /api/v1/* endpoints except /api/v1/openapi.json
  // One failure count per client for every way of presenting the key.
  const credentialFailures = new FailureLimiter();
  const authMiddleware = createAuthMiddleware({
    sqlite,
    authMode: config.authMode,
    envApiKey: config.apiKey,
    trustedProxyIps: config.trustedProxyIps,
    failureLimiter: credentialFailures,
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
        200: { description: 'Session established', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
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
        200: { description: 'Session cleared', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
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
        'Returns HMAC-SHA256(apiKey, "mattervault-server-proof:v1:" + nonce) as hex. Clients compare it with their own computation before sending the key.',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({ nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/) }),
            },
          },
        },
      },
      responses: {
        200: { description: 'Proof', content: { 'application/json': { schema: z.object({ proof: z.string() }) } } },
        409: { description: 'No API key is set', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const activeKey = getActiveApiKey(sqlite, config.apiKey);
      if (!activeKey) {
        return c.json(jsonError('NO_API_KEY', 'This vault has no API key yet. Generate one in Settings › API.'), 409);
      }
      return c.json({ proof: serverProof(activeKey, c.req.valid('json').nonce) }, 200);
    }
  );

  // Meta endpoint for lightweight mobile sync checks
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/meta',
      tags: ['System'],
      summary: 'Get vault metadata for mobile delta sync',
      responses: {
        200: {
          description: 'Vault metadata',
          content: { 'application/json': { schema: MetaResponseSchema } },
        },
      },
    }),
    (c) => {
      const stats = sqlite
        .prepare(
          `SELECT
            COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS total,
            COALESCE(SUM(CASE WHEN deleted_at IS NULL AND status <> 'retired' AND (name IS NULL OR TRIM(name) = '' OR area_id IS NULL OR category_id IS NULL) THEN 1 ELSE 0 END), 0) AS unsorted,
            COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS trashed,
            -- Includes trashed rows on purpose: a delete bumps updated_at, so it moves lastModified.
            MAX(updated_at) AS lastModified
           FROM devices`
        )
        .get() as { total: number; unsorted: number; trashed: number; lastModified: string | null };
      const taxonomyModified = (
        sqlite.prepare("SELECT value FROM settings WHERE key = 'vault_modified_at'").get() as
          | { value: string }
          | undefined
      )?.value;
      // ISO-8601 UTC strings compare correctly as text.
      const lastModified = [stats.lastModified, taxonomyModified]
        .filter((v): v is string => Boolean(v))
        .sort()
        .at(-1);

      const httpsReady =
        config.autoTls && fs.existsSync(config.tlsCertPath) && fs.existsSync(config.tlsKeyPath);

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

      const owner = findCodeOwner(sqlite, parsed);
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

  // Helper to sync tags for a device
  const syncDeviceTags = (deviceId: string, tagNames: string[]) => {
    const clean = [...new Set(tagNames.map((t) => t.trim()).filter(Boolean))];
    sqlite.prepare('DELETE FROM device_tags WHERE device_id = ?').run(deviceId);
    const findTag = sqlite.prepare('SELECT id FROM tags WHERE LOWER(name) = LOWER(?)');
    const insertTag = sqlite.prepare('INSERT INTO tags (id, name) VALUES (?, ?)');
    const linkTag = sqlite.prepare('INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)');
    for (const name of clean) {
      let row = findTag.get(name) as { id: string } | undefined;
      if (!row) {
        const id = newId();
        insertTag.run(id, name);
        row = { id };
      }
      linkTag.run(deviceId, row.id);
    }
  };

  /**
   * Resolves client-supplied area/category references before they reach a write.
   * Without this, a stale id (an area deleted in another tab, or a client working from a
   * cached list) trips SQLite's foreign-key constraint and surfaces as an opaque 500.
   */
  const findMissingReference = (
    areaId: string | null | undefined,
    categoryId: string | null | undefined
  ): { field: 'areaId' | 'categoryId'; id: string } | null => {
    if (areaId && !sqlite.prepare('SELECT 1 FROM areas WHERE id = ?').get(areaId)) {
      return { field: 'areaId', id: areaId };
    }
    if (categoryId && !sqlite.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) {
      return { field: 'categoryId', id: categoryId };
    }
    return null;
  };

  const invalidReferenceError = (missing: { field: 'areaId' | 'categoryId'; id: string }) =>
    jsonError(
      'INVALID_REFERENCE',
      missing.field === 'areaId'
        ? 'That area no longer exists. It may have been deleted in another session — reload and choose another area.'
        : 'That category no longer exists. It may have been deleted in another session — reload and choose another category.',
      { field: missing.field, id: missing.id }
    );

  /**
   * Backstop for the race the check above cannot close: an area deleted between the
   * lookup and the write. Keeps the constraint from reaching the generic 500 handler.
   */
  const isForeignKeyError = (err: unknown): boolean =>
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === 'SQLITE_CONSTRAINT_FOREIGNKEY';

  const invalidCodeError = (err: PairingCodeError) =>
    jsonError('INVALID_PAIRING_CODE', err.message, err.protocol ? { protocol: err.protocol } : undefined);

  const duplicateError = (existingDeviceId: string | null) =>
    jsonError('DUPLICATE_PAYLOAD', 'A device with this pairing code already exists in your vault.', {
      ...(existingDeviceId ? { existingDeviceId } : {}),
    });

  /**
   * MV-06: areas, categories and tags have no updated_at of their own, so their edits
   * are recorded here and folded into meta.lastModified. Without it a sync client
   * polling lastModified never noticed a renamed area or a new category.
   */
  const touchVault = () => {
    sqlite
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('vault_modified_at', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(new Date().toISOString());
  };

  /** Live devices only, unless includeDeleted — a trashed device is "not found" to every write path. */
  const getDeviceById = (id: string, opts: { includeDeleted?: boolean } = {}) => {
    const row = sqlite
      .prepare(
        `SELECT ${DEVICE_SELECT_COLUMNS} FROM devices WHERE id = ?${opts.includeDeleted ? '' : ' AND deleted_at IS NULL'}`
      )
      .get(id) as any | undefined;
    if (!row) return null;
    return hydrateDevices(sqlite, [row])[0];
  };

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
      const clauses: string[] = [];
      const params: unknown[] = [];

      if (query.updatedSince) {
        // Delta sync: include tombstones (deletedAt set) so clients can drop trashed devices.
        clauses.push('d.updated_at > ?');
        params.push(query.updatedSince);
      } else {
        clauses.push('d.deleted_at IS NULL');
      }
      if (query.unsorted === 'true') {
        // Same definition as the shared isIncomplete() (web "Incomplete" chip); parity is tested.
        clauses.push(
          "(d.status <> 'retired' AND (d.name IS NULL OR TRIM(d.name) = '' OR d.area_id IS NULL OR d.category_id IS NULL))"
        );
      }
      if (query.areaId) {
        clauses.push('d.area_id = ?');
        params.push(query.areaId);
      }
      if (query.categoryId) {
        clauses.push('d.category_id = ?');
        params.push(query.categoryId);
      }
      if (query.status) {
        clauses.push('d.status = ?');
        params.push(query.status);
      }
      if (query.tag) {
        clauses.push(
          'EXISTS (SELECT 1 FROM device_tags dt JOIN tags t ON t.id = dt.tag_id WHERE dt.device_id = d.id AND LOWER(t.name) = LOWER(?))'
        );
        params.push(query.tag);
      }
      // `q` is applied after the query with the shared matchesSearch(), the exact function
      // the web client uses (MV-14). The old SQL LIKE missed area, category and tag names
      // and treated % and _ as wildcards. Vaults are small enough that this is cheap.

      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = sqlite
        .prepare(
          `SELECT
            d.id, d.name, d.vendor_id AS vendorId, d.product_id AS productId, d.category_id AS categoryId,
            d.area_id AS areaId, d.location_detail AS locationDetail, d.manufacturer, d.model,
            d.serial_number AS serialNumber, d.status, d.is_favorite AS isFavorite, d.notes,
            d.sticker_image_path AS stickerImagePath, d.device_image_path AS deviceImagePath,
            d.purchase_date AS purchaseDate, d.created_at AS createdAt, d.updated_at AS updatedAt,
            d.deleted_at AS deletedAt
          FROM devices d
          ${whereSql}
          ORDER BY d.updated_at DESC`
        )
        .all(...params) as any[];

      let devices = hydrateDevices(sqlite, rows);
      if (query.protocol) {
        devices = devices.filter((d) => hasProtocol(d, query.protocol!));
      }
      if (query.q?.trim()) {
        const areaNames = new Map(
          (sqlite.prepare('SELECT id, name FROM areas').all() as { id: string; name: string }[]).map((r) => [r.id, r.name])
        );
        const categoryNames = new Map(
          (sqlite.prepare('SELECT id, name FROM categories').all() as { id: string; name: string }[]).map((r) => [
            r.id,
            r.name,
          ])
        );
        devices = devices.filter((d) =>
          matchesSearch(d, query.q!, {
            areaName: d.areaId ? areaNames.get(d.areaId) : null,
            categoryName: d.categoryId ? categoryNames.get(d.categoryId) : null,
          })
        );
      }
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
      let codes: ParsedPairingCode[];
      try {
        codes = parseCodeInputs(body.codes);
      } catch (err) {
        if (err instanceof PairingCodeError) return c.json(invalidCodeError(err), 422);
        throw err;
      }

      const dupId = findBlockingOwner(sqlite, codes);
      if (dupId) {
        return c.json(duplicateError(dupId), 409);
      }

      const missingRef = findMissingReference(body.areaId, body.categoryId);
      if (missingRef) {
        return c.json(invalidReferenceError(missingRef), 422);
      }

      const { vendorId, productId, serialNumber: codeSerial } = matterIdentity(codes);
      const serialNumber = body.serialNumber?.trim() || codeSerial;
      let manufacturer = body.manufacturer?.trim() || null;
      let model = body.model?.trim() || null;
      if ((!manufacturer || !model) && vendorId != null && productId != null) {
        const dclResult = await dcl.lookup(vendorId, productId);
        manufacturer = manufacturer ?? dclResult.vendorName;
        model = model ?? dclResult.productName;
      }

      const id = newId();
      const now = new Date().toISOString();

      try {
        sqlite.transaction(() => {
          sqlite
            .prepare(
              `INSERT INTO devices (
                id, name, vendor_id, product_id,
                category_id, area_id, location_detail, manufacturer, model, serial_number,
                status, is_favorite, notes, purchase_date, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              id,
              body.name?.trim() || null,
              vendorId,
              productId,
              body.categoryId ?? null,
              body.areaId ?? null,
              body.locationDetail?.trim() || null,
              manufacturer,
              model,
              serialNumber,
              body.status ?? 'active',
              body.isFavorite ? 1 : 0,
              body.notes ?? null,
              body.purchaseDate ?? null,
              now,
              now
            );
          insertCodes(sqlite, id, codes, { now });
          syncDeviceTags(id, body.tagNames ?? []);
        })();
      } catch (err) {
        if (isDuplicateCodeError(err)) {
          return c.json(duplicateError(findBlockingOwner(sqlite, codes)), 409);
        }
        throw err;
      }

      mirror.schedule();
      return c.json(getDeviceById(id)!, 201);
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
      const existing = getDeviceById(id);
      if (!existing) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);

      const body = c.req.valid('json');

      // `codes` is the device's full new set: kept codes by id, new ones by payload.
      let newCodes: ParsedPairingCode[] = [];
      let keptIds: string[] | null = null;
      if (body.codes !== undefined) {
        const existingIds = new Set(existing.codes.map((code) => code.id));
        keptIds = [];
        try {
          for (const entry of body.codes) {
            if ('id' in entry) {
              if (!existingIds.has(entry.id)) {
                return c.json(jsonError('NOT_FOUND', 'That code is not on this device', { codeId: entry.id }), 404);
              }
              keptIds.push(entry.id);
            } else {
              newCodes.push(parsePairingInput(entry.payload, entry.protocol));
            }
          }
          // The same code twice, among new codes or a new copy of a kept one.
          const kept = existing.codes.filter((code) => keptIds!.includes(code.id));
          parseCodeInputs([
            ...kept.map((code) => ({ payload: code.qrPayload ?? code.manualCode, protocol: code.protocol })),
            ...newCodes.map((code) => ({ payload: code.qrPayload ?? code.manualCode, protocol: code.protocol })),
          ]);
        } catch (err) {
          if (err instanceof PairingCodeError) return c.json(invalidCodeError(err), 422);
          throw err;
        }
      }

      const missingRef = findMissingReference(
        body.areaId !== undefined ? body.areaId : undefined,
        body.categoryId !== undefined ? body.categoryId : undefined
      );
      if (missingRef) {
        return c.json(invalidReferenceError(missingRef), 422);
      }

      const dupId = findBlockingOwner(sqlite, newCodes, id);
      if (dupId) {
        return c.json(duplicateError(dupId), 409);
      }

      // The Matter vendor/product id follow the codes when they change.
      let { vendorId, productId } = existing;
      if (keptIds) {
        const finalCodes = [
          ...existing.codes
            .filter((code) => keptIds!.includes(code.id))
            .map((code) => parsePairingInput(code.qrPayload ?? code.manualCode, code.protocol)),
          ...newCodes,
        ];
        ({ vendorId, productId } = matterIdentity(finalCodes));
      }

      const now = new Date().toISOString();
      try {
        sqlite.transaction(() => {
          sqlite
            .prepare(
              `UPDATE devices SET
                name = ?, vendor_id = ?, product_id = ?,
                category_id = ?, area_id = ?, location_detail = ?, manufacturer = ?, model = ?,
                serial_number = ?, status = ?, is_favorite = ?, notes = ?, purchase_date = ?, updated_at = ?
              WHERE id = ?`
            )
            .run(
              body.name !== undefined ? body.name?.trim() || null : existing.name,
              vendorId,
              productId,
              body.categoryId !== undefined ? body.categoryId : existing.categoryId,
              body.areaId !== undefined ? body.areaId : existing.areaId,
              body.locationDetail !== undefined
                ? body.locationDetail?.trim() || null
                : existing.locationDetail,
              body.manufacturer !== undefined ? body.manufacturer?.trim() || null : existing.manufacturer,
              body.model !== undefined ? body.model?.trim() || null : existing.model,
              body.serialNumber !== undefined ? body.serialNumber?.trim() || null : existing.serialNumber,
              body.status ?? existing.status,
              body.isFavorite !== undefined ? (body.isFavorite ? 1 : 0) : existing.isFavorite ? 1 : 0,
              body.notes !== undefined ? body.notes : existing.notes,
              body.purchaseDate !== undefined ? body.purchaseDate : existing.purchaseDate,
              now,
              id
            );

          if (keptIds) {
            const removed = existing.codes.filter((code) => !keptIds!.includes(code.id));
            const del = sqlite.prepare('DELETE FROM pairing_codes WHERE id = ? AND device_id = ?');
            for (const code of removed) del.run(code.id, id);
            // Kept codes take the order the client sent; new ones follow.
            const reorder = sqlite.prepare('UPDATE pairing_codes SET sort_order = ? WHERE id = ?');
            keptIds.forEach((codeId, i) => reorder.run(i, codeId));
            insertCodes(sqlite, id, newCodes, { startOrder: keptIds.length, now });
          }

          if (body.tagNames !== undefined) {
            syncDeviceTags(id, body.tagNames);
          }
        })();
      } catch (err) {
        if (isDuplicateCodeError(err)) {
          return c.json(duplicateError(findBlockingOwner(sqlite, newCodes, id)), 409);
        }
        throw err;
      }

      mirror.schedule();
      return c.json(getDeviceById(id)!, 200);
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
        201: { description: 'The device, with the new code last', content: { 'application/json': { schema: DeviceSchema } } },
        404: { description: 'Not found', content: { 'application/json': { schema: ApiErrorSchema } } },
        409: { description: 'Another device (or this one) already has this code', content: { 'application/json': { schema: ApiErrorSchema } } },
        422: { description: 'Not a valid pairing code, or the device already has the maximum number of codes', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const existing = getDeviceById(id);
      if (!existing) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);
      if (existing.codes.length >= MAX_CODES_PER_DEVICE) {
        return c.json(jsonError('TOO_MANY_CODES', `A device can hold up to ${MAX_CODES_PER_DEVICE} codes.`), 422);
      }
      const input = c.req.valid('json');
      let code: ParsedPairingCode;
      try {
        code = parsePairingInput(input.payload, input.protocol);
      } catch (err) {
        if (err instanceof PairingCodeError) return c.json(invalidCodeError(err), 422);
        throw err;
      }
      // Here the device itself counts too: the same code twice on one device is a mistake.
      const owner = findCodeOwner(sqlite, code);
      if (owner?.blocking || (owner && owner.deviceId === id)) {
        return c.json(duplicateError(owner.deviceId), 409);
      }

      const now = new Date().toISOString();
      try {
        sqlite.transaction(() => {
          insertCodes(sqlite, id, [code], { startOrder: existing.codes.length, now });
          if (existing.vendorId == null && code.protocol === 'matter') {
            const { vendorId, productId } = matterIdentity([code]);
            sqlite.prepare('UPDATE devices SET vendor_id = ?, product_id = ? WHERE id = ?').run(vendorId, productId, id);
          }
          sqlite.prepare('UPDATE devices SET updated_at = ? WHERE id = ?').run(now, id);
        })();
      } catch (err) {
        if (isDuplicateCodeError(err)) return c.json(duplicateError(findBlockingOwner(sqlite, [code])), 409);
        throw err;
      }
      mirror.schedule();
      return c.json(getDeviceById(id)!, 201);
    }
  );

  // Remove one code from a device
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/devices/{id}/codes/{codeId}',
      tags: ['Codes'],
      summary: 'Remove a pairing code from a device',
      description: "A device keeps at least one code: removing the last one is refused (LAST_CODE). Delete the device instead.",
      request: { params: z.object({ id: z.string(), codeId: z.string() }) },
      responses: {
        200: { description: 'The device without that code', content: { 'application/json': { schema: DeviceSchema } } },
        404: { description: 'Device or code not found', content: { 'application/json': { schema: ApiErrorSchema } } },
        422: { description: 'That is the device\'s only code', content: { 'application/json': { schema: ApiErrorSchema } } },
      },
    }),
    (c) => {
      const { id, codeId } = c.req.valid('param');
      const existing = getDeviceById(id);
      if (!existing) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);
      if (!existing.codes.some((code) => code.id === codeId)) {
        return c.json(jsonError('NOT_FOUND', 'That code is not on this device'), 404);
      }
      if (existing.codes.length === 1) {
        return c.json(jsonError('LAST_CODE', 'A device needs at least one code. Delete the device instead.'), 422);
      }
      const now = new Date().toISOString();
      sqlite.transaction(() => {
        sqlite.prepare('DELETE FROM pairing_codes WHERE id = ? AND device_id = ?').run(codeId, id);
        const remaining = existing.codes
          .filter((code) => code.id !== codeId)
          .map((code) => parsePairingInput(code.qrPayload ?? code.manualCode, code.protocol));
        const { vendorId, productId } = matterIdentity(remaining);
        sqlite
          .prepare('UPDATE devices SET vendor_id = ?, product_id = ?, updated_at = ? WHERE id = ?')
          .run(vendorId, productId, now, id);
      })();
      mirror.schedule();
      return c.json(getDeviceById(id)!, 200);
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
        200: { description: 'Moved to Trash', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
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
      const body = c.req.valid('json');

      const missing = findMissingReference(body.areaId, body.categoryId);
      if (missing) {
        return c.json(invalidReferenceError(missing), 422);
      }

      const now = new Date().toISOString();
      const setParts: string[] = ['updated_at = ?'];
      const baseValues: unknown[] = [now];

      if (body.areaId !== undefined) {
        setParts.push('area_id = ?');
        baseValues.push(body.areaId);
      }
      if (body.categoryId !== undefined) {
        setParts.push('category_id = ?');
        baseValues.push(body.categoryId);
      }
      if (body.status !== undefined) {
        setParts.push('status = ?');
        baseValues.push(body.status);
      }

      const cleanTags = [...new Set((body.addTags ?? []).map((t) => t.trim()).filter(Boolean))];
      let updated = 0;

      const applyBulkUpdate = sqlite.transaction(() => {
        const updateStmt = sqlite.prepare(`UPDATE devices SET ${setParts.join(', ')} WHERE id = ?`);
        const existsStmt = sqlite.prepare('SELECT id FROM devices WHERE id = ? AND deleted_at IS NULL');
        const findTag = sqlite.prepare('SELECT id FROM tags WHERE LOWER(name) = LOWER(?)');
        const insertTag = sqlite.prepare('INSERT INTO tags (id, name) VALUES (?, ?)');
        const linkTag = sqlite.prepare(
          'INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)'
        );

        const tagIds: string[] = [];
        for (const tagName of cleanTags) {
          let row = findTag.get(tagName) as { id: string } | undefined;
          if (!row) {
            const tid = newId();
            insertTag.run(tid, tagName);
            row = { id: tid };
          }
          tagIds.push(row.id);
        }

        for (const id of body.ids) {
          if (!existsStmt.get(id)) continue;
          updateStmt.run(...baseValues, id);
          for (const tid of tagIds) {
            linkTag.run(id, tid);
          }
          updated++;
        }
      });

      try {
        applyBulkUpdate();
      } catch (err) {
        if (isForeignKeyError(err)) {
          updated = 0;
          return c.json(
            invalidReferenceError(
              body.areaId ? { field: 'areaId', id: body.areaId } : { field: 'categoryId', id: body.categoryId ?? '' }
            ),
            422
          );
        }
        throw err;
      }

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
      const ids = [...new Set(sourceIds)].filter((id) => id !== targetId);
      if (ids.length === 0) {
        return c.json(jsonError('NOTHING_TO_MERGE', 'Choose at least one other device to merge.'), 422);
      }
      const target = getDeviceById(targetId);
      const sources = ids.map((id) => getDeviceById(id));
      if (!target || sources.some((d) => !d)) {
        return c.json(jsonError('NOT_FOUND', 'One of these devices is no longer in your vault.'), 404);
      }
      const result = mergeDevices(sqlite, trash, config.uploadsDir, target, sources as NonNullable<typeof target>[]);
      if (!result.ok) return c.json(jsonError(result.code, result.message), result.status);
      mirror.schedule();
      return c.json(getDeviceById(targetId)!, 200);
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
      const rows = sqlite
        .prepare(
          `SELECT ${DEVICE_SELECT_COLUMNS} FROM devices
           WHERE deleted_at IS NOT NULL
           ORDER BY deleted_at DESC`
        )
        .all() as any[];
      const items = hydrateDevices(sqlite, rows).map((d) => ({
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
              'Another device in your vault already uses this pairing code, so this one cannot be restored. Delete or edit that device first.',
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
      const restored: string[] = [];
      const conflicts: { id: string; existingDeviceId: string }[] = [];
      sqlite.transaction(() => {
        for (const id of new Set(ids)) {
          const result = trash.restore(id);
          if (result.ok) restored.push(id);
          else if (result.reason === 'duplicate') {
            conflicts.push({ id, existingDeviceId: result.existingDeviceId });
          }
        }
      })();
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
    kind: z
      .enum(['sticker', 'device'])
      .openapi({ param: { name: 'kind', in: 'path' }, description: 'Which photo: the pairing sticker or the device itself' }),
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
      'Multipart upload with a single `file` field (PNG, WebP or JPEG, up to 10 MB). Replaces and deletes any previous photo of the same kind, and bumps the device\'s `updatedAt`.',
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
      200: { description: 'Removed (also when there was no photo)', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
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

    const ext =
      file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const filename = `${id}-${kind}-${Date.now()}.${ext}`;
    await fsp.writeFile(path.join(config.uploadsDir, filename), buf);

    const prevPath = kind === 'sticker' ? existing.stickerImagePath : existing.deviceImagePath;
    if (prevPath) {
      await fsp.unlink(path.join(config.uploadsDir, prevPath)).catch(() => {});
    }

    const col = kind === 'sticker' ? 'sticker_image_path' : 'device_image_path';
    sqlite
      .prepare(`UPDATE devices SET ${col} = ?, updated_at = ? WHERE id = ?`)
      .run(filename, new Date().toISOString(), id);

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

    const fullPath = path.join(config.uploadsDir, path.basename(relPath));
    if (!fs.existsSync(fullPath)) return c.json(jsonError('NOT_FOUND', 'Image file missing'), 404);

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
    const relPath = kind === 'sticker' ? existing.stickerImagePath : existing.deviceImagePath;
    if (relPath) {
      await fsp.unlink(path.join(config.uploadsDir, path.basename(relPath))).catch(() => {});
    }
    const col = kind === 'sticker' ? 'sticker_image_path' : 'device_image_path';
    sqlite
      .prepare(`UPDATE devices SET ${col} = NULL, updated_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id);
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
      const rows = sqlite
        .prepare('SELECT id, name, floor, icon, sort_order AS sortOrder FROM areas ORDER BY sort_order ASC, name ASC')
        .all() as any[];
      return c.json(rows, 200);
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
      const body = c.req.valid('json');
      const dup = sqlite
        .prepare('SELECT id FROM areas WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1')
        .get(body.name) as { id: string } | undefined;
      if (dup) {
        return c.json(jsonError('DUPLICATE_AREA', 'An area with this name already exists.'), 409);
      }

      const id = newId();
      const area = {
        id,
        name: body.name,
        floor: body.floor ?? null,
        icon: body.icon ?? null,
        sortOrder: body.sortOrder ?? 0,
      };
      sqlite
        .prepare('INSERT INTO areas (id, name, floor, icon, sort_order) VALUES (?, ?, ?, ?, ?)')
        .run(area.id, area.name, area.floor, area.icon, area.sortOrder);
      touchVault();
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
      const existing = sqlite
        .prepare('SELECT id, name, floor, icon, sort_order AS sortOrder FROM areas WHERE id = ?')
        .get(id) as any;
      if (!existing) return c.json(jsonError('NOT_FOUND', 'Area not found'), 404);
      const body = c.req.valid('json');
      const nextName = body.name ?? existing.name;
      const dup = sqlite
        .prepare('SELECT id FROM areas WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1')
        .get(nextName, id) as { id: string } | undefined;
      if (dup) {
        return c.json(jsonError('DUPLICATE_AREA', 'An area with this name already exists.'), 409);
      }

      const updated = {
        id,
        name: nextName,
        floor: body.floor !== undefined ? body.floor : existing.floor,
        icon: body.icon !== undefined ? body.icon : existing.icon,
        sortOrder: body.sortOrder ?? existing.sortOrder,
      };
      sqlite
        .prepare('UPDATE areas SET name = ?, floor = ?, icon = ?, sort_order = ? WHERE id = ?')
        .run(updated.name, updated.floor, updated.icon, updated.sortOrder, id);
      touchVault();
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
      const { id } = c.req.valid('param');
      // ON DELETE SET NULL changes these devices without touching updated_at, which would
      // hide the change from ?updatedSince= delta sync. Bump them in the same transaction.
      sqlite.transaction(() => {
        sqlite.prepare('UPDATE devices SET updated_at = ? WHERE area_id = ?').run(new Date().toISOString(), id);
        sqlite.prepare('DELETE FROM areas WHERE id = ?').run(id);
        touchVault();
      })();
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
      const rows = sqlite.prepare('SELECT id, name, icon, color FROM categories ORDER BY name ASC').all() as any[];
      return c.json(rows, 200);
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
      const body = c.req.valid('json');
      const dup = sqlite
        .prepare('SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1')
        .get(body.name) as { id: string } | undefined;
      if (dup) {
        return c.json(
          jsonError('DUPLICATE_CATEGORY', 'A category with this name already exists.'),
          409
        );
      }

      const cat = {
        id: newId(),
        name: body.name,
        icon: body.icon ?? null,
        color: body.color ?? null,
      };
      sqlite
        .prepare('INSERT INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)')
        .run(cat.id, cat.name, cat.icon, cat.color);
      touchVault();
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
      const existing = sqlite.prepare('SELECT id, name, icon, color FROM categories WHERE id = ?').get(id) as any;
      if (!existing) return c.json(jsonError('NOT_FOUND', 'Category not found'), 404);
      const body = c.req.valid('json');
      const nextName = body.name ?? existing.name;
      const dup = sqlite
        .prepare('SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1')
        .get(nextName, id) as { id: string } | undefined;
      if (dup) {
        return c.json(
          jsonError('DUPLICATE_CATEGORY', 'A category with this name already exists.'),
          409
        );
      }

      const updated = {
        id,
        name: nextName,
        icon: body.icon !== undefined ? body.icon : existing.icon,
        color: body.color !== undefined ? body.color : existing.color,
      };
      sqlite
        .prepare('UPDATE categories SET name = ?, icon = ?, color = ? WHERE id = ?')
        .run(updated.name, updated.icon, updated.color, id);
      touchVault();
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
      const { id } = c.req.valid('param');
      sqlite.transaction(() => {
        sqlite
          .prepare('UPDATE devices SET updated_at = ? WHERE category_id = ?')
          .run(new Date().toISOString(), id);
        sqlite.prepare('DELETE FROM categories WHERE id = ?').run(id);
        touchVault();
      })();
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
      const rows = sqlite.prepare('SELECT id, name FROM tags ORDER BY name ASC').all() as any[];
      return c.json(rows, 200);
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
      const { name } = c.req.valid('json');
      const existing = sqlite
        .prepare('SELECT id, name FROM tags WHERE LOWER(name) = LOWER(?)')
        .get(name) as any;
      if (existing) return c.json(existing, 201);
      const tag = { id: newId(), name };
      sqlite.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(tag.id, tag.name);
      touchVault();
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
      const { id } = c.req.valid('param');
      const { name } = c.req.valid('json');
      const existing = sqlite.prepare('SELECT id, name FROM tags WHERE id = ?').get(id) as
        | { id: string; name: string }
        | undefined;
      if (!existing) return c.json(jsonError('NOT_FOUND', 'Tag not found'), 404);
      const target = sqlite
        .prepare('SELECT id, name FROM tags WHERE LOWER(name) = LOWER(?) AND id != ? LIMIT 1')
        .get(name, id) as { id: string; name: string } | undefined;

      sqlite.transaction(() => {
        // The devices' tag list changes either way, so delta sync must hand them out again.
        sqlite
          .prepare('UPDATE devices SET updated_at = ? WHERE id IN (SELECT device_id FROM device_tags WHERE tag_id = ?)')
          .run(new Date().toISOString(), id);
        if (target) {
          sqlite
            .prepare(
              'INSERT OR IGNORE INTO device_tags (device_id, tag_id) SELECT device_id, ? FROM device_tags WHERE tag_id = ?'
            )
            .run(target.id, id);
          sqlite.prepare('DELETE FROM device_tags WHERE tag_id = ?').run(id);
          sqlite.prepare('DELETE FROM tags WHERE id = ?').run(id);
        } else {
          sqlite.prepare('UPDATE tags SET name = ? WHERE id = ?').run(name, id);
        }
        touchVault();
      })();
      mirror.schedule();
      return c.json(target ? { ...target, merged: true } : { id, name, merged: false }, 200);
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
      const { id } = c.req.valid('param');
      sqlite.transaction(() => {
        sqlite
          .prepare(
            'UPDATE devices SET updated_at = ? WHERE id IN (SELECT device_id FROM device_tags WHERE tag_id = ?)'
          )
          .run(new Date().toISOString(), id);
        sqlite.prepare('DELETE FROM tags WHERE id = ?').run(id);
        touchVault();
      })();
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
    summary: 'Download the whole vault',
    description:
      'Returns every device not in Trash, with areas, categories and tags, as an attachment. `format=json` (default) is the vault bundle accepted by `POST /api/v1/import`; `format=zip` wraps it as `vault.json` together with the photos under `uploads/`; `format=csv` is a spreadsheet with one row per code (Device, Area, Category, Protocol, Code, PIN, QR text, …), for spreadsheets, password managers and scripts. CSV is export-only.',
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
    const bundle = buildExportBundle(sqlite, config.appVersion);
    const dateSlug = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      return c.body(buildCodesCsv(bundle), 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="mattervault-codes-${dateSlug}.csv"`,
      });
    }

    const jsonBytes = new TextEncoder().encode(JSON.stringify(bundle, null, 2) + '\n');

    if (format === 'json') {
      return c.body(jsonBytes, 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="mattervault-export-${dateSlug}.json"`,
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
        const imgPath = path.join(config.uploadsDir, path.basename(rel));
        if (fs.existsSync(imgPath)) {
          entries[`uploads/${path.basename(rel)}`] = new Uint8Array(await fsp.readFile(imgPath));
        }
      }
    }

    const zipped = zipSync(entries, { level: 6 });
    return c.body(Buffer.from(zipped), 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="mattervault-export-${dateSlug}.zip"`,
    });
  });

  // Import (with dry-run preview & deduplication)
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/import',
      tags: ['Backup & Export'],
      summary: 'Import a MatterVault JSON export bundle',
      description: 'Accepts current exports (schemaVersion 2) and older ones (schemaVersion 1, one Matter code per device).',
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
      const summary = importVaultBundle(sqlite, bundle, {
        dryRun: dryRun === 'true',
        strategy,
      });
      if (dryRun !== 'true') {
        touchVault();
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
        404: {
          description: 'Snapshot file not found',
          content: { 'application/json': { schema: ApiErrorSchema } },
        },
      },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { format } = c.req.valid('query');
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
          'Content-Type':
            format === 'json' ? 'application/json; charset=utf-8' : 'application/x-sqlite3',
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
      },
    }),
    async (c) => {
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
        sqlite
          .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('api_key', ?)")
          .run(generated);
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
