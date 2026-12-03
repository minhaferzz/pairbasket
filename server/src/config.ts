import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import cron from 'node-cron';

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

/**
 * The settings PairBasket couldn't make sense of. It refuses to start rather than guess: a
 * misspelt AUTH_MODE falling back to `none` would leave the vault open.
 */
/** The shortest API_KEY the server starts with (a generated key is 35 characters). */
export const MIN_API_KEY_LENGTH = 20;

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`PairBasket can't start: fix these settings.\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

const AUTH_MODES = ['none', 'proxy', 'apikey'] as const;

/** The server's version, from its package.json (one level up from src/ and from dist/). */
function packageVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
const TRUE_WORDS = ['1', 'true', 'yes', 'on'];
const FALSE_WORDS = ['0', 'false', 'no', 'off'];
// Only real origins (scheme, host, optional *. subdomain wildcard and port). A bare `*`, a
// keyword, or anything with `;` would widen or rewrite the CSP header.
const ORIGIN = /^https?:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i;

/**
 * Reads the settings from the environment (`env`), with `overrides` taking precedence (tests
 * pass these). Throws ConfigError listing every value that isn't valid.
 */
export function loadConfig(overrides: Partial<AppConfig> = {}, env: NodeJS.ProcessEnv = process.env): AppConfig {
  const problems: string[] = [];
  /** A variable's value, or undefined when it's unset or blank. */
  const read = (name: string) => env[name]?.trim() || undefined;

  const int = (name: string, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER) => {
    const raw = read(name);
    if (raw === undefined) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < min || value > max) {
      problems.push(
        `${name}=${raw} isn't valid: use a whole number${max === Number.MAX_SAFE_INTEGER ? ` of at least ${min}` : ` from ${min} to ${max}`}.`
      );
      return fallback;
    }
    return value;
  };

  const bool = (name: string, fallback: boolean) => {
    const raw = read(name)?.toLowerCase();
    if (raw === undefined) return fallback;
    if (TRUE_WORDS.includes(raw)) return true;
    if (FALSE_WORDS.includes(raw)) return false;
    problems.push(`${name}=${read(name)} isn't valid: use true or false.`);
    return fallback;
  };

  const port = (name: string, fallback: number) => int(name, fallback, 1, 65535);

  const authMode = (() => {
    if (overrides.authMode) return overrides.authMode;
    const raw = read('AUTH_MODE')?.toLowerCase() ?? 'none';
    if ((AUTH_MODES as readonly string[]).includes(raw)) return raw as AppConfig['authMode'];
    problems.push(`AUTH_MODE=${read('AUTH_MODE')} isn't valid: use apikey, proxy or none.`);
    return 'none';
  })();

  const frameAncestors = (() => {
    if (overrides.frameAncestors) return overrides.frameAncestors;
    const entries = splitList(env.FRAME_ANCESTORS);
    const bad = entries.filter((o) => !ORIGIN.test(o));
    if (bad.length) {
      problems.push(
        `FRAME_ANCESTORS has entries that aren't origins: ${bad.join(', ')}. List origins such as https://homeassistant.local:8123.`
      );
    }
    return entries.filter((o) => ORIGIN.test(o));
  })();

  const autoBackupCron = (() => {
    if (overrides.autoBackupCron) return overrides.autoBackupCron;
    const raw = read('AUTO_BACKUP_CRON') ?? '0 3 * * *';
    if (!cron.validate(raw)) {
      problems.push(`AUTO_BACKUP_CRON="${raw}" isn't a cron schedule (for example "0 3 * * *" for 3 a.m. daily).`);
    }
    return raw;
  })();

  const dataDir = path.resolve(overrides.dataDir ?? read('DATA_DIR') ?? './data');
  // Each one an IP address or an IPv4 range such as 172.16.0.0/12. A typo can't be let
  // through: requests from a trusted proxy are believed about who sent them.
  const trustedProxies = () => {
    const entries = splitList(env.TRUSTED_PROXY_IPS);
    for (const entry of entries) {
      const [address, bits, ...extra] = entry.split('/');
      const valid =
        bits === undefined
          ? net.isIP(address!) !== 0
          : !extra.length && net.isIPv4(address!) && /^\d{1,2}$/.test(bits) && Number(bits) <= 32;
      if (!valid) {
        problems.push(
          `TRUSTED_PROXY_IPS has "${entry}", which isn't an IP address or an IPv4 range (for example 172.16.0.0/12).`
        );
      }
    }
    return entries;
  };
  // A key typed into the environment has to be one nobody can guess: the server's proof for
  // the phone app (/api/v1/auth/proof) is an HMAC keyed with it, and one answer is enough to try
  // guesses offline. A generated key (Settings › API key) is 24 random bytes.
  const apiKeyFromEnv = read('API_KEY');
  if (apiKeyFromEnv !== undefined && apiKeyFromEnv.length < MIN_API_KEY_LENGTH) {
    problems.push(
      `API_KEY is ${apiKeyFromEnv.length} characters; it needs at least ${MIN_API_KEY_LENGTH}, random ones. Leave it unset and use Generate key in Settings › API key, or make one with: openssl rand -base64 32`
    );
  }

  const config: AppConfig = {
    port: overrides.port ?? port('PORT', 3000),
    autoTls: overrides.autoTls ?? bool('AUTO_TLS', false),
    httpsPort: overrides.httpsPort ?? port('HTTPS_PORT', 3443),
    publicHttpsPort: overrides.publicHttpsPort ?? port('PUBLIC_HTTPS_PORT', 8443),
    tlsCertPath: overrides.tlsCertPath ?? (read('TLS_CERT_PATH') || path.join(dataDir, 'certs', 'cert.pem')),
    tlsKeyPath: overrides.tlsKeyPath ?? (read('TLS_KEY_PATH') || path.join(dataDir, 'certs', 'key.pem')),
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, 'pairbasket.db'),
    mirrorPath: overrides.mirrorPath ?? path.join(dataDir, 'vault.json'),
    uploadsDir: overrides.uploadsDir ?? path.join(dataDir, 'uploads'),
    backupsDir: overrides.backupsDir ?? path.join(dataDir, 'backups'),
    authMode,
    trustedProxyIps: overrides.trustedProxyIps ?? trustedProxies(),
    allowedHosts: overrides.allowedHosts ?? splitList(env.ALLOWED_HOSTS),
    frameAncestors,
    apiKey: overrides.apiKey ?? apiKeyFromEnv,
    autoJsonMirror: overrides.autoJsonMirror ?? bool('AUTO_JSON_MIRROR', true),
    dclLookupEnabled: overrides.dclLookupEnabled ?? bool('DCL_LOOKUP_ENABLED', true),
    debugErrors: overrides.debugErrors ?? bool('DEBUG_ERRORS', false),
    autoBackupCron,
    autoBackupRetention: overrides.autoBackupRetention ?? int('AUTO_BACKUP_RETENTION', 14, 1),
    trashRetentionDays: overrides.trashRetentionDays ?? int('TRASH_RETENTION_DAYS', 30, 1),
    syncTombstoneMax: overrides.syncTombstoneMax ?? int('SYNC_TOMBSTONE_MAX', 50000, 100),
    appVersion: overrides.appVersion ?? read('APP_VERSION') ?? packageVersion(),
    webDistDir:
      overrides.webDistDir ?? path.resolve(read('WEB_DIST_DIR') ?? path.resolve(import.meta.dirname, '../../web/dist')),
  };
  if (problems.length) throw new ConfigError(problems);
  return config;
}
