import crypto from 'node:crypto';
import net from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import type Database from 'better-sqlite3';
import type { Context, MiddlewareHandler } from 'hono';
import {
  DEVICE_TOKEN_PREFIX,
  PAIRING_CODE_PREFIX,
  parseDeviceToken,
  type DeviceTokenService,
} from '../services/deviceTokens.js';
import { getCookie } from 'hono/cookie';

export type AuthMode = 'none' | 'proxy' | 'apikey';

export const SESSION_COOKIE = 'pairbasket_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function getActiveApiKey(sqlite: Database.Database, envApiKey?: string): string | null {
  const row = sqlite.prepare("SELECT value FROM settings WHERE key = 'api_key'").get() as { value: string } | undefined;
  return row?.value?.trim() || envApiKey?.trim() || null;
}

/**
 * Compares two secrets in constant time, whatever they are. Their SHA-256 digests are what's
 * compared: always 32 bytes each, so a key of another length (or one whose characters take
 * more bytes) can't make timingSafeEqual throw, and the time taken doesn't say how long the
 * right key is.
 */
export function timingSafeEquals(a: string, b: string): boolean {
  const digest = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

/**
 * Browser sessions are derived from the active API key rather than stored, so rotating or
 * clearing the key invalidates every outstanding session without extra bookkeeping.
 */
export function issueSessionToken(activeKey: string, now = Date.now()): string {
  const expiresAt = now + SESSION_TTL_MS;
  const mac = crypto.createHmac('sha256', activeKey).update(`session:${expiresAt}`).digest('hex');
  return `${expiresAt}.${mac}`;
}

/**
 * Proves to the mobile app that this server holds its API key, without the app sending the
 * key first. The app sends a random nonce; this returns HMAC-SHA256(key, label + nonce) and
 * the app checks it with its own copy. A device that merely answers at the same address on
 * another network can't produce it, so the app never hands its key to the wrong machine.
 * The label keeps these proofs from ever matching a session token's MAC (`session:…`).
 */
export const SERVER_PROOF_LABEL = 'pairbasket-server-proof:v1:';

export function serverProof(activeKey: string, nonce: string): string {
  return crypto.createHmac('sha256', activeKey).update(`${SERVER_PROOF_LABEL}${nonce}`).digest('hex');
}

export function isValidSessionToken(token: string | undefined, activeKey: string | null, now = Date.now()): boolean {
  if (!token || !activeKey) return false;
  const [expiresRaw, mac] = token.split('.');
  if (!expiresRaw || !mac) return false;
  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;
  const expected = crypto.createHmac('sha256', activeKey).update(`session:${expiresAt}`).digest('hex');
  return timingSafeEquals(mac, expected);
}

/** Normalizes IPv6-mapped IPv4 (`::ffff:10.0.0.4`) and strips a zone id. */
function normalizeIp(ip: string): string {
  const withoutZone = ip.split('%')[0];
  const mapped = withoutZone.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return (mapped ? mapped[1] : withoutZone).toLowerCase();
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

/** Matches a peer address against an exact IP or an IPv4 CIDR such as `172.16.0.0/12`. */
export function ipMatches(peer: string, entry: string): boolean {
  const normalizedPeer = normalizeIp(peer);
  const normalizedEntry = normalizeIp(entry);
  if (!normalizedEntry.includes('/')) {
    return normalizedPeer === normalizedEntry;
  }
  const [network, bitsRaw, ...extra] = normalizedEntry.split('/');
  // Only digits: Number('') is 0, and a /0 range matches every address, so "10.0.0.1/" would
  // trust everyone. (Config refuses such entries at startup too.)
  if (extra.length || !/^\d{1,2}$/.test(bitsRaw ?? '')) return false;
  const bits = Number(bitsRaw);
  if (bits > 32) return false;
  const peerInt = ipv4ToInt(normalizedPeer);
  const netInt = ipv4ToInt(network);
  if (peerInt === null || netInt === null) return false;
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return (peerInt & mask) >>> 0 === (netInt & mask) >>> 0;
}

export function isTrustedProxy(peer: string | undefined, trusted: string[]): boolean {
  if (!peer || trusted.length === 0) return false;
  return trusted.some((entry) => ipMatches(peer, entry));
}

/**
 * Connection info is unavailable on some adapters (and in-process test requests), so this
 * never throws — callers treat an unknown peer as untrusted.
 */
export function peerAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
}

/**
 * The address a request really came from. Behind a trusted reverse proxy every request
 * arrives from the proxy, so the client is taken from the rightmost `X-Forwarded-For`
 * entry, the one the proxy itself appended. The header is ignored from anyone else,
 * since a direct caller could write whatever it liked there.
 */
export function clientAddress(c: Context, trustedProxyIps: string[]): string | undefined {
  const peer = peerAddress(c);
  if (peer && isTrustedProxy(peer, trustedProxyIps)) {
    const hops = (c.req.header('x-forwarded-for') ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) return normalizeIp(last);
  }
  return peer ? normalizeIp(peer) : undefined;
}

/**
 * Whether the browser reached us over HTTPS: directly (the built-in TLS listener), or via a
 * trusted reverse proxy that terminated TLS and says so in `X-Forwarded-Proto`.
 */
export function isHttpsRequest(c: Context, trustedProxyIps: string[]): boolean {
  if (c.req.url.startsWith('https://')) return true;
  const peer = peerAddress(c);
  if (!peer || !isTrustedProxy(peer, trustedProxyIps)) return false;
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return proto === 'https';
}

/**
 * Counts failed credential attempts per client and blocks a client that keeps failing.
 * Shared by the unlock screen and the Bearer header, so neither is a way around the other.
 *
 * Entries are kept oldest first (a client's window restarting moves it to the end), so expired
 * ones are dropped from the front without scanning the rest, and the map never holds more than
 * `maxEntries`. Past that, the oldest entry goes first: it's the nearest to expiring anyway.
 */
export class FailureLimiter {
  private readonly entries = new Map<string, { count: number; firstAt: number }>();

  constructor(
    private readonly maxFailures = 10,
    private readonly windowMs = 5 * 60 * 1000,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 10_000
  ) {}

  isBlocked(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (this.now() - entry.firstAt >= this.windowMs) {
      this.entries.delete(key);
      return false;
    }
    return entry.count >= this.maxFailures;
  }

  recordFailure(key: string): void {
    const now = this.now();
    const entry = this.entries.get(key);
    if (entry && now - entry.firstAt < this.windowMs) {
      entry.count += 1;
      return;
    }
    this.entries.delete(key);
    this.dropExpired(now);
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value!;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { count: 1, firstAt: now });
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  /** How many clients are being counted. For tests. */
  get size(): number {
    return this.entries.size;
  }

  private dropExpired(now: number): void {
    for (const [key, entry] of this.entries) {
      if (now - entry.firstAt < this.windowMs) return;
      this.entries.delete(key);
    }
  }
}

/**
 * Suffixes that only resolve inside a home network (or a tailnet), so an outside website
 * can't point them at this server. `.ts.net` names are issued by Tailscale per tailnet.
 */
const PRIVATE_NAME_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal', '.localhost', '.ts.net'];

/** The hostname from a Host header: no port, no IPv6 brackets, no trailing dot, lower case. */
export function hostnameOf(hostHeader: string): string {
  let host = hostHeader.trim().toLowerCase();
  if (host.startsWith('[')) {
    host = host.slice(1, host.indexOf(']') === -1 ? undefined : host.indexOf(']'));
  } else if (host.split(':').length === 2) {
    host = host.split(':')[0]!;
  }
  return host.replace(/\.$/, '');
}

/**
 * DNS-rebinding guard. A malicious website can point its own domain at this server's LAN
 * address and then read the API from the visitor's browser, as same-origin requests under
 * its own name. Such requests carry the attacker's domain in `Host`, so only names an
 * outsider can't control are answered: IP addresses, single-label machine names such as
 * `tower`, private-network suffixes, and whatever ALLOWED_HOSTS lists (`*.example.com`
 * matches any subdomain).
 */
export function isAllowedHost(hostHeader: string | undefined, allowedHosts: string[]): boolean {
  if (!hostHeader) return true; // only non-browser clients omit Host; rebinding needs a browser
  const host = hostnameOf(hostHeader);
  if (!host) return false;
  if (net.isIP(host)) return true;
  if (!host.includes('.')) return true;
  if (host === 'localhost' || PRIVATE_NAME_SUFFIXES.some((s) => host.endsWith(s))) return true;
  return allowedHosts.some((entry) => {
    const e = entry.trim().toLowerCase().replace(/\.$/, '');
    if (!e) return false;
    if (e.startsWith('*.')) return host.endsWith(e.slice(1));
    return host === e;
  });
}

declare module 'hono' {
  interface ContextVariableMap {
    /**
     * Set when the request came with a phone's own key: that key's id. Phones sync and
     * manage the vault; keys, server settings and the database copy stay with the main key.
     */
    phoneKeyId: string;
  }
}

const unauthorized = (c: Context, message: string) => c.json({ error: { code: 'UNAUTHORIZED', message } }, 401);

export function createAuthMiddleware(options: {
  sqlite: Database.Database;
  authMode: AuthMode;
  envApiKey?: string;
  trustedProxyIps?: string[];
  failureLimiter?: FailureLimiter;
  /** Phones' own keys (`pbd.…`), accepted wherever the main key is. */
  deviceTokens?: DeviceTokenService;
}): MiddlewareHandler {
  const trustedProxyIps = options.trustedProxyIps ?? [];
  const limiter = options.failureLimiter ?? new FailureLimiter();

  return async (c, next) => {
    const activeKey = getActiveApiKey(options.sqlite, options.envApiKey);
    const authHeader = c.req.header('authorization') ?? '';

    // An explicit Bearer token is always decisive: a caller that presents one either gets
    // in or is rejected, and never silently falls through to a weaker check.
    // Wrong keys count against the same per-client limit as the unlock screen.
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const client = clientAddress(c, trustedProxyIps) ?? 'unknown';
      if (limiter.isBlocked(client)) {
        return c.json(
          { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many wrong API keys. Try again in a few minutes.' } },
          429
        );
      }
      const token = authHeader.slice(7).trim();
      if (activeKey && token && timingSafeEquals(token, activeKey)) {
        await next();
        return;
      }
      // A pairing code (the QR in Settings) opens one thing: trading it for a phone key.
      if (options.deviceTokens && token.startsWith(PAIRING_CODE_PREFIX)) {
        if (
          c.req.method === 'POST' &&
          c.req.path === '/api/v1/auth/devices' &&
          options.deviceTokens.usePairing(token)
        ) {
          await next();
          return;
        }
        limiter.recordFailure(client);
        return c.json(
          {
            error: {
              code: 'PAIRING_EXPIRED',
              message:
                'That QR has expired or was already used. Show a new one in the web app, in Settings › Phones and tablets.',
            },
          },
          401
        );
      }
      if (options.deviceTokens && token.startsWith(DEVICE_TOKEN_PREFIX)) {
        const result = options.deviceTokens.verify(token);
        if (result === 'ok') {
          c.set('phoneKeyId', parseDeviceToken(token)!.id);
          await next();
          return;
        }
        limiter.recordFailure(client);
        if (result === 'revoked') {
          return c.json(
            {
              error: {
                code: 'KEY_REVOKED',
                message:
                  'This phone or tablet was disconnected from PairBasket (its key was revoked in Settings). Connect it again.',
              },
            },
            401
          );
        }
        return unauthorized(c, 'Invalid Bearer API key.');
      }
      limiter.recordFailure(client);
      return unauthorized(c, 'Invalid Bearer API key.');
    }

    if (options.authMode === 'none') {
      await next();
      return;
    }

    if (options.authMode === 'apikey') {
      if (!activeKey) {
        return unauthorized(
          c,
          'AUTH_MODE=apikey requires an API key. Set API_KEY, or generate one in Settings while running in another mode.'
        );
      }
      if (isValidSessionToken(getCookie(c, SESSION_COOKIE), activeKey)) {
        await next();
        return;
      }
      return unauthorized(c, 'Unlock PairBasket with its API key to continue.');
    }

    // proxy mode. The identity header is only meaningful when the request actually arrived
    // through the reverse proxy: anyone who can reach this port directly can set it themselves.
    const peer = peerAddress(c);
    if (trustedProxyIps.length === 0) {
      return unauthorized(
        c,
        'AUTH_MODE=proxy requires TRUSTED_PROXY_IPS to be set to the address of your reverse proxy, otherwise the identity header can be spoofed by any client.'
      );
    }
    if (!isTrustedProxy(peer, trustedProxyIps)) {
      return unauthorized(
        c,
        `Identity headers are only accepted from TRUSTED_PROXY_IPS (request came from ${peer ?? 'an unknown address'}).`
      );
    }

    const remoteUser = c.req.header('remote-user')?.trim() || c.req.header('x-forwarded-user')?.trim();
    if (remoteUser) {
      await next();
      return;
    }

    return unauthorized(c, 'Missing trusted proxy user header or valid Bearer API key.');
  };
}
