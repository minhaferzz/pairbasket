import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { OpenAPIHono } from '@hono/zod-openapi';
import { SyncService } from '@pairbasket/shared';
import type { AppConfig } from './config.js';
import { openDatabase, type DbHandle } from './db/index.js';
import { createVaultStore } from './db/vaultStore.js';
import {
  allowedHostsOnly,
  sameOriginChanges,
  handleErrors,
  mirrorVaultChanges,
  requestSizeLimits,
  securityHeaders,
} from './http/middleware.js';
import { jsonError } from './http/openapi.js';
import { FailureLimiter, createAuthMiddleware } from './middleware/auth.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBackupRoutes } from './routes/backups.js';
import type { RouteContext } from './routes/context.js';
import { registerDeviceRoutes } from './routes/devices.js';
import { registerImageRoutes } from './routes/images.js';
import { registerHomeAssistantRoutes } from './routes/homeAssistant.js';
import { registerIntegrationRoutes } from './routes/integrations.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { registerSyncRoutes } from './routes/sync.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerTaxonomyRoutes } from './routes/taxonomy.js';
import { registerTrashRoutes } from './routes/trash.js';
import { registerZWaveJsServerRoutes } from './routes/zwaveJsServer.js';
import { BackupService } from './services/backup.js';
import { DclService } from './services/dcl.js';
import { DeviceTokenService } from './services/deviceTokens.js';
import { HomeAssistantSettings } from './services/homeAssistant.js';
import type { WebSocketFactory } from './services/webSocketClient.js';
import { ZWaveJsServerSettings } from './services/zwaveJsServer.js';
import { IntegrationCache } from './services/integrationCache.js';
import { VaultMirrorService } from './services/mirror.js';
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

/**
 * The PairBasket server: the database and the services around it, the middleware every
 * request passes, and the routes, one file per area in routes/. The web app is served from
 * WEB_DIST_DIR when it's there.
 */
export function createPairBasketServer(
  config: AppConfig,
  /** For tests: stand-ins for the WebSockets to Home Assistant and to the Z-Wave JS server. */
  options: { homeAssistantWebSocket?: WebSocketFactory; zwaveJsServerWebSocket?: WebSocketFactory } = {}
): ServerContext {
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
  const dclEnabled = getSettingBool('dcl_lookup_enabled', config.dclLookupEnabled);

  // This vault's id, made once: a phone connecting again (after its key was revoked) checks
  // it's the same vault, and then keeps its unsent changes rather than merging afresh.
  sqlite.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('vault_id', ?)").run(crypto.randomUUID());
  const vaultId = (sqlite.prepare("SELECT value FROM settings WHERE key = 'vault_id'").get() as { value: string })
    .value;

  const mirror = new VaultMirrorService(sqlite, config.mirrorPath, config.appVersion, config.autoJsonMirror);
  const backup = new BackupService(
    sqlite,
    config.backupsDir,
    config.appVersion,
    config.autoBackupRetention,
    config.debugErrors
  );
  const dcl = new DclService(sqlite, dclEnabled);
  // Every rule for devices, codes, Trash, merge and lists lives in the shared store, which
  // the mobile app runs too. The routes translate HTTP to and from it.
  const store = createVaultStore(sqlite);
  // Every photo file is reached through this: random names, and paths checked to stay inside.
  const uploads = new UploadsFolder(config.uploadsDir);
  const trash = new TrashService(store, uploads, config.trashRetentionDays);
  const sync = new SyncService(store, store.db);
  sync.capTombstones(config.syncTombstoneMax);
  const deviceTokens = new DeviceTokenService(sqlite);
  const integrationCache = new IntegrationCache(sqlite);

  const ctx: RouteContext = {
    config,
    sqlite,
    store,
    sync,
    mirror,
    backup,
    dcl,
    trash,
    uploads,
    deviceTokens,
    homeAssistant: { settings: new HomeAssistantSettings(sqlite), webSocket: options.homeAssistantWebSocket },
    zwaveJsServer: { settings: new ZWaveJsServerSettings(sqlite), webSocket: options.zwaveJsServerWebSocket },
    integrationCache,
    vaultId,
    copyPhoto: (from, _id, kind) => {
      const src = uploads.tryFile(from);
      if (!src || !fs.existsSync(src)) return null;
      const filename = uploads.newName(kind, path.extname(from));
      fs.copyFileSync(src, uploads.file(filename));
      return filename;
    },
  };

  const app = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(jsonError('VALIDATION_ERROR', 'Request validation failed', { issues: result.error.issues }), 400);
      }
    },
  });
  app.openAPIRegistry.registerComponent('securitySchemes', 'BearerAuth', { type: 'http', scheme: 'bearer' });

  handleErrors(app, config);
  app.use('*', securityHeaders(config));
  app.use('/api/*', requestSizeLimits());
  if (config.authMode === 'none') app.use('/api/*', allowedHostsOnly(config));
  app.use('/api/*', sameOriginChanges());

  // Open to anyone: the health check and the API document.
  registerSystemRoutes(app, ctx);

  // Everything else under /api/v1 needs the key, a phone's key or a session (unless
  // AUTH_MODE=none). Unlocking and the server proof are how a caller gets or checks one, so
  // they're open. One failure count per client for every way of presenting the key.
  const credentialFailures = new FailureLimiter();
  const authMiddleware = createAuthMiddleware({
    sqlite,
    authMode: config.authMode,
    envApiKey: config.apiKey,
    trustedProxyIps: config.trustedProxyIps,
    failureLimiter: credentialFailures,
    deviceTokens,
  });
  const UNAUTHENTICATED_PATHS = new Set(['/api/v1/openapi.json', '/api/v1/auth/session', '/api/v1/auth/proof']);
  app.use('/api/v1/*', async (c, next) => {
    if (UNAUTHENTICATED_PATHS.has(c.req.path) && c.req.method !== 'DELETE') {
      await next();
      return;
    }
    return authMiddleware(c, next);
  });
  app.use('/api/v1/*', mirrorVaultChanges(sync, mirror));

  registerAuthRoutes(app, ctx, credentialFailures);
  registerSettingsRoutes(app, ctx);
  registerDeviceRoutes(app, ctx);
  registerSyncRoutes(app, ctx);
  registerTrashRoutes(app, ctx);
  registerImageRoutes(app, ctx);
  registerTaxonomyRoutes(app, ctx);
  registerBackupRoutes(app, ctx);
  registerIntegrationRoutes(app, ctx);
  registerHomeAssistantRoutes(app, ctx);
  registerZWaveJsServerRoutes(app, ctx);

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
