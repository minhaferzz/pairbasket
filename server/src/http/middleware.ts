import crypto from 'node:crypto';
import type { SyncService } from '@pairbasket/shared';
import { VaultError } from '@pairbasket/shared';
import type { MiddlewareHandler } from 'hono';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { AppConfig } from '../config.js';
import { hostnameOf, isAllowedHost } from '../middleware/auth.js';
import type { VaultMirrorService } from '../services/mirror.js';
import { jsonError } from './openapi.js';

/**
 * Turns errors into the API's error answer. A deliberate HTTP error or a vault rule keeps its
 * status and message; anything else is logged with an id and answered with a plain 500.
 */
export function handleErrors(app: OpenAPIHono, config: AppConfig): void {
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
}

/**
 * Browser hardening on every response. Framing is limited to PairBasket itself plus any
 * FRAME_ANCESTORS (so a Home Assistant or dashboard iframe can still be allowed), which stops
 * another site from framing the app to trick clicks. nosniff keeps uploads and JSON from ever
 * being read as HTML or script.
 */
export function securityHeaders(config: AppConfig): MiddlewareHandler {
  const frameAncestors = ["'self'", ...config.frameAncestors].join(' ');
  return async (c, next) => {
    await next();
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('Content-Security-Policy', `frame-ancestors ${frameAncestors}`);
    c.res.headers.set('Referrer-Policy', 'same-origin');
  };
}

const MB = 1024 * 1024;

/**
 * How much a request may send, checked before it's read into memory: photos up to 10 MB (plus
 * the form around them), a whole vault for a restore or an app's sync, a list import, and little else.
 * Anything bigger is refused with 413.
 */
export function requestSizeLimits(): MiddlewareHandler {
  const limitFor = (method: string, pathname: string) => {
    if (method === 'POST' && /^\/api\/v1\/devices\/[^/]+\/images\/[^/]+$/.test(pathname))
      return { bytes: 11 * MB, what: 'A photo' };
    if (pathname === '/api/v1/import' || pathname === '/api/v1/sync/push')
      return { bytes: 50 * MB, what: 'A restore or sync' };
    // Up to 5000 devices, each of which may carry a few KB of notes.
    if (pathname === '/api/v1/import/devices' || pathname === '/api/v1/import/zwave-js-ui')
      return { bytes: 32 * MB, what: 'A list import' };
    return { bytes: 1 * MB, what: 'A request' };
  };
  return async (c, next) => {
    const limit = limitFor(c.req.method, c.req.path);
    return bodyLimit({
      maxSize: limit.bytes,
      onError: (c) =>
        c.json(jsonError('PAYLOAD_TOO_LARGE', `${limit.what} can be at most ${Math.round(limit.bytes / MB)} MB.`), 413),
    })(c, next);
  };
}

/**
 * DNS-rebinding guard, for AUTH_MODE=none. Then the API is open to anything that can reach it,
 * and a malicious website can use DNS rebinding to reach it from a visitor's browser under the
 * attacker's own domain name. The other modes need a key or proxy login the attacker's page
 * doesn't have, so they don't need this (and keep working under any name).
 */
export function allowedHostsOnly(config: AppConfig): MiddlewareHandler {
  return async (c, next) => {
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
  };
}

/**
 * Refuses a change sent by another website. A page elsewhere (or another app on this
 * address, on another port) can make the browser send a form, an upload or a bodiless POST to
 * the vault, and without a key (AUTH_MODE=none), or with a proxy's cookie, it would be obeyed.
 *
 * Only changes are checked: a read sent this way can't be seen by the site that sent it.
 * Requests with an Authorization header are left alone, since no website can make a browser
 * add one without the server's leave (CORS), which this server never gives: that's the phones
 * and scripts. For the rest, the browser says where the request came from, and it must be
 * this page: Sec-Fetch-Site (every current browser), or else Origin, which must name the
 * address the request was sent to. A request with neither didn't come from a browser.
 */
export function sameOriginChanges(): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method;
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || c.req.header('authorization')) {
      return next();
    }
    const site = c.req.header('sec-fetch-site');
    const origin = c.req.header('origin');
    // "none": typed in or opened from a bookmark, which a page can't do.
    const allowed = site
      ? site === 'same-origin' || site === 'none'
      : // Behind a proxy, the address the browser used. (A page can't set this header itself:
        // the browser would ask the server first, as for Authorization.)
        !origin || sameHost(origin, c.req.header('x-forwarded-host') ?? c.req.header('host'));
    if (allowed) return next();
    return c.json(
      jsonError(
        'CROSS_SITE_REQUEST',
        'This change came from another website, so it was refused. Make it from PairBasket itself.'
      ),
      403
    );
  };
}

/** Whether an Origin header names the host (and port) a request was sent to. */
function sameHost(origin: string, host: string | undefined): boolean {
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.split(',')[0]!.trim().toLowerCase();
  } catch {
    // "null" (a sandboxed frame, a file) or junk: not this page.
    return false;
  }
}

/**
 * Keeps vault.json up to date: after any request that changed the vault, the mirror is
 * scheduled. A change is anything that moved the sync sequence, which every write to devices,
 * codes, areas, categories and tags does (shared/src/vault/syncSchema.ts), so a route needn't
 * remember to, and a dry run or an edit that changed nothing doesn't rewrite the file.
 */
export function mirrorVaultChanges(sync: SyncService, mirror: VaultMirrorService): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return next();
    const before = sync.currentSeq();
    try {
      await next();
    } finally {
      if (sync.currentSeq() !== before) mirror.schedule();
    }
  };
}
