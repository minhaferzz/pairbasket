import fs from 'node:fs';
import https from 'node:https';
import { serve, type ServerType } from '@hono/node-server';
import { createMatterVaultServer } from './app.js';
import { loadConfig } from './config.js';
import { getActiveApiKey } from './middleware/auth.js';

const config = loadConfig();
const ctx = createMatterVaultServer(config);

// Surface auth misconfiguration at boot: both of these look like they are protecting the
// vault from inside the UI, and neither actually is.
const activeKey = getActiveApiKey(ctx.dbHandle.sqlite, config.apiKey);
if (config.authMode === 'none' && activeKey) {
  console.warn(
    '[MatterVault] An API key is set but AUTH_MODE=none, so /api/v1/* is open to anyone who can reach this port. ' +
      'Set AUTH_MODE=apikey to require the key, or AUTH_MODE=proxy if a reverse proxy authenticates for you.'
  );
}
if (config.authMode === 'proxy' && config.trustedProxyIps.length === 0) {
  console.error(
    '[MatterVault] AUTH_MODE=proxy but TRUSTED_PROXY_IPS is empty, so identity headers are rejected and only ' +
      'Bearer API keys will work. Set TRUSTED_PROXY_IPS to your reverse proxy address (e.g. 172.16.0.0/12).'
  );
}
if (config.authMode === 'apikey' && !activeKey) {
  console.error(
    '[MatterVault] AUTH_MODE=apikey but no API key is configured, so every request will be rejected. ' +
      'Set API_KEY to a long random value.'
  );
}

// Initial atomic JSON mirror sync & backup scheduler startup
if (ctx.mirror.isEnabled()) {
  void ctx.mirror.flushNow();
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
      `[MatterVault] v${config.appVersion} listening on http://0.0.0.0:${info.port} (data: ${config.dataDir}, auth: ${config.authMode})`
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
          `[MatterVault] HTTPS listening on https://0.0.0.0:${info.port} (public port: ${config.publicHttpsPort})`
        );
      }
    );
  } else {
    console.warn(
      `[MatterVault] AUTO_TLS is enabled, but cert/key not found at ${config.tlsCertPath}`
    );
  }
}

const shutdown = async () => {
  console.log('[MatterVault] Shutting down...');
  await ctx.mirror.flushNow();
  server.close();
  httpsServer?.close();
  ctx.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
