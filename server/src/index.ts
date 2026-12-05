import fs from 'node:fs';
import https from 'node:https';
import { serve, type ServerType } from '@hono/node-server';
import { createPairBasketServer } from './app.js';
import { ConfigError, loadConfig, type AppConfig } from './config.js';
import { getActiveApiKey } from './middleware/auth.js';

// A setting PairBasket can't make sense of stops it here, with every problem listed, rather
// than starting with a guess (a misspelt AUTH_MODE must not leave the vault open).
let config: AppConfig;
try {
  config = loadConfig();
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(`[PairBasket] ${err.message}`);
  process.exit(1);
}
const ctx = createPairBasketServer(config);

// IPv6 ranges aren't matched (single IPv6 addresses are): say so rather than ignore them.
const ipv6Ranges = config.trustedProxyIps.filter((entry) => entry.includes(':') && entry.includes('/'));
if (ipv6Ranges.length) {
  console.warn(
    `[PairBasket] TRUSTED_PROXY_IPS has IPv6 ranges, which aren't supported and are ignored: ${ipv6Ranges.join(', ')}. ` +
      "List the proxy's IPv6 address itself, or an IPv4 range."
  );
}

// Surface auth misconfiguration at boot: both of these look like they are protecting the
// vault from inside the UI, and neither actually is.
const activeKey = getActiveApiKey(ctx.dbHandle.sqlite, config.apiKey);
if (config.authMode === 'none' && activeKey) {
  console.warn(
    '[PairBasket] An API key is set but AUTH_MODE=none, so /api/v1/* is open to anyone who can reach this port. ' +
      'Set AUTH_MODE=apikey to require the key, or AUTH_MODE=proxy if a reverse proxy authenticates for you.'
  );
}
if (config.authMode === 'proxy' && config.trustedProxyIps.length === 0) {
  console.error(
    '[PairBasket] AUTH_MODE=proxy but TRUSTED_PROXY_IPS is empty, so identity headers are rejected and only ' +
      'Bearer API keys will work. Set TRUSTED_PROXY_IPS to your reverse proxy address (e.g. 172.16.0.0/12).'
  );
}
if (config.authMode === 'apikey' && !activeKey) {
  console.error(
    '[PairBasket] AUTH_MODE=apikey but no API key is configured, so every request will be rejected. ' +
      'Set API_KEY to a long random value.'
  );
}

// Initial atomic JSON mirror sync & backup scheduler startup
if (ctx.mirror.isEnabled()) {
  ctx.mirror.flushInBackground();
}
ctx.backup.startSchedule(config.autoBackupCron);
// Purge devices that have been in Trash longer than TRASH_RETENTION_DAYS (now, then every 6h).
ctx.trash.startSchedule();

const server = serve(
  {
    fetch: ctx.app.fetch,
    port: config.port,
  },
  (info) => {
    console.log(
      `[PairBasket] v${config.appVersion} listening on http://0.0.0.0:${info.port} (data: ${config.dataDir}, auth: ${config.authMode})`
    );
  }
);

let httpsServer: ServerType | null = null;
if (config.autoTls) {
  if (fs.existsSync(config.tlsCertPath) && fs.existsSync(config.tlsKeyPath)) {
    httpsServer = serve(
      {
        fetch: ctx.app.fetch,
        port: config.httpsPort,
        createServer: https.createServer,
        serverOptions: {
          cert: fs.readFileSync(config.tlsCertPath),
          key: fs.readFileSync(config.tlsKeyPath),
        },
      },
      (info) => {
        console.log(
          `[PairBasket] HTTPS listening on https://0.0.0.0:${info.port} (public port: ${config.publicHttpsPort})`
        );
      }
    );
  } else {
    console.warn(`[PairBasket] AUTO_TLS is enabled, but cert/key not found at ${config.tlsCertPath}`);
  }
}

/** Stops accepting connections and waits for the ones in progress (closes once all are done). */
const closeServer = (s: ServerType | null) => new Promise<void>((done) => (s ? s.close(() => done()) : done()));

// In order: stop taking requests and let those in progress finish, so nothing writes after the
// mirror is saved; save vault.json; then stop the schedules and close the database. A shutdown
// that hangs (a stuck connection) is cut short rather than left running.
const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('[PairBasket] Shutting down...');
  setTimeout(() => {
    console.error('[PairBasket] Shutdown took too long; exiting.');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  let code = 0;
  try {
    await Promise.all([closeServer(server), closeServer(httpsServer)]);
    // A backup being written finishes before the database closes under it.
    ctx.backup.stopSchedule();
    await ctx.backup.idle();
    await ctx.mirror.flushNow();
  } catch (err) {
    console.error('[PairBasket] Error while shutting down:', err);
    code = 1;
  } finally {
    ctx.close();
  }
  process.exit(code);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
