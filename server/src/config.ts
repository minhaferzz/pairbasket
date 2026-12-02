import path from 'node:path';

export interface AppConfig {
  port: number;
  autoTls: boolean;
  httpsPort: number;
  publicHttpsPort: number;
  tlsCertPath: string;
  tlsKeyPath: string;
  dataDir: string;
  dbPath: string;
  mirrorPath: string;
  uploadsDir: string;
  backupsDir: string;
  authMode: 'none' | 'proxy' | 'apikey';
  trustedProxyIps: string[];
  /** Extra hostnames answered in AUTH_MODE=none (DNS-rebinding guard). `*.example.com` allowed. */
  allowedHosts: string[];
  /** Extra origins allowed to embed PairBasket in a frame (e.g. a Home Assistant panel). */
  frameAncestors: string[];
  apiKey?: string;
  autoJsonMirror: boolean;
  dclLookupEnabled: boolean;
  debugErrors: boolean;
  autoBackupCron: string;
  autoBackupRetention: number;
  trashRetentionDays: number;
  /** Most deletion records (tombstones) kept for sync clients; past it, the oldest go. */
  syncTombstoneMax: number;
  appVersion: string;
  webDistDir: string;
}

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(/[,\s]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function parseBool(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value === '') return defaultValue;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const dataDir = path.resolve(overrides.dataDir ?? process.env.DATA_DIR ?? './data');
  const authRaw = (overrides.authMode ?? process.env.AUTH_MODE ?? 'none').toLowerCase();
  const authMode: 'none' | 'proxy' | 'apikey' =
    authRaw === 'proxy' ? 'proxy' : authRaw === 'apikey' ? 'apikey' : 'none';

  return {
    port: overrides.port ?? Number(process.env.PORT ?? 3000),
    autoTls: overrides.autoTls ?? parseBool(process.env.AUTO_TLS, false),
    httpsPort: overrides.httpsPort ?? Number(process.env.HTTPS_PORT ?? 3443),
    publicHttpsPort: overrides.publicHttpsPort ?? Number(process.env.PUBLIC_HTTPS_PORT ?? 8443),
    tlsCertPath:
      overrides.tlsCertPath ??
      (process.env.TLS_CERT_PATH?.trim() || path.join(dataDir, 'certs', 'cert.pem')),
    tlsKeyPath:
      overrides.tlsKeyPath ??
      (process.env.TLS_KEY_PATH?.trim() || path.join(dataDir, 'certs', 'key.pem')),
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, 'pairbasket.db'),
    mirrorPath: overrides.mirrorPath ?? path.join(dataDir, 'vault.json'),
    uploadsDir: overrides.uploadsDir ?? path.join(dataDir, 'uploads'),
    backupsDir: overrides.backupsDir ?? path.join(dataDir, 'backups'),
    authMode,
    trustedProxyIps:
      overrides.trustedProxyIps ??
      (process.env.TRUSTED_PROXY_IPS ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    allowedHosts: overrides.allowedHosts ?? splitList(process.env.ALLOWED_HOSTS),
    frameAncestors:
      overrides.frameAncestors ??
      // Only real origins (scheme, host, optional *. subdomain wildcard and port). A bare `*`,
      // a keyword, or anything with `;` would widen or rewrite the CSP header, so it is dropped.
      splitList(process.env.FRAME_ANCESTORS).filter((o) =>
        /^https?:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i.test(o)
      ),
    apiKey: overrides.apiKey ?? (process.env.API_KEY?.trim() || undefined),
    autoJsonMirror: overrides.autoJsonMirror ?? parseBool(process.env.AUTO_JSON_MIRROR, true),
    dclLookupEnabled: overrides.dclLookupEnabled ?? parseBool(process.env.DCL_LOOKUP_ENABLED, true),
    debugErrors: overrides.debugErrors ?? parseBool(process.env.DEBUG_ERRORS, false),
    autoBackupCron: overrides.autoBackupCron ?? (process.env.AUTO_BACKUP_CRON ?? '0 3 * * *'),
    autoBackupRetention:
      overrides.autoBackupRetention ?? Math.max(1, Number(process.env.AUTO_BACKUP_RETENTION ?? 14)),
    trashRetentionDays:
      overrides.trashRetentionDays ??
      Math.max(1, Math.trunc(Number(process.env.TRASH_RETENTION_DAYS ?? 30)) || 30),
    syncTombstoneMax:
      overrides.syncTombstoneMax ??
      Math.max(100, Math.trunc(Number(process.env.SYNC_TOMBSTONE_MAX ?? 50000)) || 50000),
    appVersion: overrides.appVersion ?? (process.env.APP_VERSION ?? '1.0.0'),
    webDistDir:
      overrides.webDistDir ??
      path.resolve(process.env.WEB_DIST_DIR ?? path.resolve(import.meta.dirname, '../../web/dist')),
  };
}
