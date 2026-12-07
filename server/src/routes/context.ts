import type { OpenAPIHono } from '@hono/zod-openapi';
import type { SyncService, VaultStore } from '@pairbasket/shared';
import type Database from 'better-sqlite3';
import type { Context } from 'hono';
import type { AppConfig } from '../config.js';
import { jsonError } from '../http/openapi.js';
import type { BackupService } from '../services/backup.js';
import type { DclService } from '../services/dcl.js';
import type { DeviceTokenService } from '../services/deviceTokens.js';
import type { HomeAssistantSettings } from '../services/homeAssistant.js';
import type { IntegrationCache } from '../services/integrationCache.js';
import type { VaultMirrorService } from '../services/mirror.js';
import type { TrashService } from '../services/trash.js';
import type { UploadsFolder } from '../services/uploads.js';
import type { ConnectionLimiter, WebSocketFactory } from '../services/webSocketClient.js';
import type { ZWaveJsServerSettings } from '../services/zwaveJsServer.js';

/** What every group of routes works with: the config, the store and the services around it. */
export interface RouteContext {
  config: AppConfig;
  sqlite: Database.Database;
  store: VaultStore;
  sync: SyncService;
  mirror: VaultMirrorService;
  backup: BackupService;
  dcl: DclService;
  trash: TrashService;
  uploads: UploadsFolder;
  deviceTokens: DeviceTokenService;
  /** The saved connection to Home Assistant, and (in tests) a stand-in for its WebSocket. */
  homeAssistant: { settings: HomeAssistantSettings; webSocket?: WebSocketFactory; limiter?: ConnectionLimiter };
  /** The saved address of a Z-Wave JS server, and (in tests) a stand-in for its WebSocket. */
  zwaveJsServer: { settings: ZWaveJsServerSettings; webSocket?: WebSocketFactory; limiter?: ConnectionLimiter };
  integrationCache: IntegrationCache;
  /** This vault's id, made once (settings `vault_id`). */
  vaultId: string;
  /** A merge copies a photo the kept device lacks: copied, not moved, as the other keeps its own. */
  copyPhoto: (from: string, id: string, kind: 'sticker' | 'device') => string | null;
}

export type App = OpenAPIHono;

/**
 * The id of the phone key a request came with (set by the auth middleware), if it came with
 * one. A phone can't make, see or revoke other keys, change server settings, or download the
 * database copy, which holds the main key.
 */
export const phoneKeyIdOf = (c: Context): string | undefined => c.get('phoneKeyId');
export const fromPhoneKey = (c: Context) => phoneKeyIdOf(c) !== undefined;
export const phoneKeyForbidden = () =>
  jsonError('FORBIDDEN', 'Phone keys are managed in the web app, in Settings › Mobile app.');
