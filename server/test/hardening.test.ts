import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { FailureLimiter, isAllowedHost } from '../src/middleware/auth.js';

const tempDirs: string[] = [];
const contexts: ServerContext[] = [];

function createTestServer(overrides: Parameters<typeof loadConfig>[0] = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-hardening-'));
  tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({ dataDir: dir, dclLookupEnabled: false, webDistDir: path.join(dir, 'no-web'), ...overrides })
  );
  contexts.push(ctx);
  return ctx;
}

/** Supplies the connection info the server reads the peer address from. */
function fromPeer(address: string) {
  return { incoming: { socket: { remoteAddress: address, remotePort: 54321, remoteFamily: 'IPv4' } } };
}

afterEach(() => {
  while (contexts.length) contexts.pop()!.close();
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const API_KEY = 'pb_test-key-long-enough-to-be-real';
const bearer = (key: string, extra: Record<string, string> = {}) => ({
  headers: { Authorization: `Bearer ${key}`, ...extra },
});
const unlock = (key: string, extra: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...extra },
  body: JSON.stringify({ apiKey: key }),
});

describe('DNS-rebinding guard (AUTH_MODE=none)', () => {
  it('answers to IPs, machine names and private-network names without any setup', () => {
    for (const host of [
      '192.168.1.20:3000',
      '10.0.0.5',
      '[::1]:3000',
      '[fe80::1]',
      'localhost:3000',
      'tower:3000',
      'TOWER',
      'tower.local',
      'nas.lan:8080',
      'vault.home.arpa',
      'vault.internal',
      'tower.tail1234.ts.net',
      'tower.local.', // trailing dot
    ]) {
      expect(isAllowedHost(host, []), host).toBe(true);
    }
  });

  it('refuses public domain names unless listed in ALLOWED_HOSTS', () => {
    expect(isAllowedHost('evil.example.com', [])).toBe(false);
    expect(isAllowedHost('vault.mydomain.com:443', [])).toBe(false);
    expect(isAllowedHost('vault.mydomain.com:443', ['vault.mydomain.com'])).toBe(true);
    expect(isAllowedHost('a.mydomain.com', ['*.mydomain.com'])).toBe(true);
    expect(isAllowedHost('mydomain.com', ['*.mydomain.com'])).toBe(false);
    expect(isAllowedHost('notmydomain.com', ['*.mydomain.com'])).toBe(false);
    // A look-alike that merely contains an allowed suffix is not allowed.
    expect(isAllowedHost('tower.local.evil.com', [])).toBe(false);
  });

  it('the API refuses a foreign Host with 421 and says exactly what to set', async () => {
    const ctx = createTestServer();
    const res = await ctx.app.request('/api/v1/devices', { headers: { Host: 'evil.example.com' } });
    expect(res.status).toBe(421);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('HOST_NOT_ALLOWED');
    expect(body.error.message).toContain('ALLOWED_HOSTS=evil.example.com');

    expect((await ctx.app.request('/api/v1/devices', { headers: { Host: '192.168.1.20:3000' } })).status).toBe(200);
    // The Docker healthcheck calls 127.0.0.1.
    expect((await ctx.app.request('/api/health', { headers: { Host: '127.0.0.1:3000' } })).status).toBe(200);
  });

  it('a configured ALLOWED_HOSTS name works', async () => {
    const ctx = createTestServer({ allowedHosts: ['vault.mydomain.com'] });
    const res = await ctx.app.request('/api/v1/devices', { headers: { Host: 'vault.mydomain.com' } });
    expect(res.status).toBe(200);
  });

  it('is not applied when a key is required, so existing domain setups keep working', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    const res = await ctx.app.request('/api/v1/devices', bearer(API_KEY, { Host: 'vault.mydomain.com' }));
    expect(res.status).toBe(200);
  });
});

describe('wrong-key limit', () => {
  it('Bearer guesses are limited like unlock attempts, per client', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    const attacker = fromPeer('192.168.1.66');
    for (let i = 0; i < 10; i++) {
      expect((await ctx.app.request('/api/v1/devices', bearer('pb_guess'), attacker)).status).toBe(401);
    }
    // Blocked now, even with the right key, so guessing can't continue...
    expect((await ctx.app.request('/api/v1/devices', bearer('pb_guess'), attacker)).status).toBe(429);
    expect((await ctx.app.request('/api/v1/devices', bearer(API_KEY), attacker)).status).toBe(429);
    // ...and the unlock screen is no way around it.
    expect((await ctx.app.request('/api/v1/auth/session', unlock(API_KEY), attacker)).status).toBe(429);
    // Other clients are unaffected.
    expect((await ctx.app.request('/api/v1/devices', bearer(API_KEY), fromPeer('192.168.1.10'))).status).toBe(200);
  });

  it("behind a trusted proxy, one client can't lock out everyone else", async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY, trustedProxyIps: ['10.0.0.2'] });
    const viaProxy = fromPeer('10.0.0.2');
    for (let i = 0; i < 10; i++) {
      await ctx.app.request('/api/v1/auth/session', unlock('wrong', { 'X-Forwarded-For': '203.0.113.9' }), viaProxy);
    }
    const attacker = await ctx.app.request(
      '/api/v1/auth/session',
      unlock(API_KEY, { 'X-Forwarded-For': '203.0.113.9' }),
      viaProxy
    );
    expect(attacker.status).toBe(429);

    const you = await ctx.app.request(
      '/api/v1/auth/session',
      unlock(API_KEY, { 'X-Forwarded-For': '198.51.100.7' }),
      viaProxy
    );
    expect(you.status).toBe(200);
  });

  it("X-Forwarded-For is ignored from untrusted peers, so it can't be used to dodge the limit", async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    const attacker = fromPeer('192.168.1.66');
    for (let i = 0; i < 10; i++) {
      await ctx.app.request('/api/v1/devices', bearer('pb_guess', { 'X-Forwarded-For': `1.2.3.${i}` }), attacker);
    }
    expect(
      (await ctx.app.request('/api/v1/devices', bearer('pb_guess', { 'X-Forwarded-For': '9.9.9.9' }), attacker)).status
    ).toBe(429);
  });

  it('a key with multibyte characters is a wrong key (401), and counts toward the limit', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    const attacker = fromPeer('192.168.1.67');
    // As long as the real key in UTF-16 units, but longer in bytes: timingSafeEqual threw on
    // this (a 500) before the failure was counted.
    const sameLength = 'é'.repeat(API_KEY.length);
    for (let i = 0; i < 10; i++) {
      expect((await ctx.app.request('/api/v1/auth/session', unlock(sameLength), attacker)).status).toBe(401);
    }
    expect((await ctx.app.request('/api/v1/auth/session', unlock(sameLength), attacker)).status).toBe(429);
  });

  it('the limit expires after the window', () => {
    let now = 0;
    const limiter = new FailureLimiter(3, 1000, () => now);
    for (let i = 0; i < 3; i++) limiter.recordFailure('a');
    expect(limiter.isBlocked('a')).toBe(true);
    now = 1000;
    expect(limiter.isBlocked('a')).toBe(false);
  });

  it('never counts more than its cap of clients, dropping the oldest first', () => {
    const now = 0;
    const limiter = new FailureLimiter(3, 1000, () => now, 100);
    for (let i = 0; i < 3; i++) limiter.recordFailure('blocked');
    for (let i = 0; i < 250; i++) limiter.recordFailure(`10.0.0.${i}`);
    expect(limiter.size).toBe(100);
    // The oldest went first; the newest are still counted.
    expect(limiter.isBlocked('blocked')).toBe(false);
    for (let i = 0; i < 2; i++) limiter.recordFailure('10.0.0.249');
    expect(limiter.isBlocked('10.0.0.249')).toBe(true);
  });

  it('drops expired clients as new ones fail, even below the cap', () => {
    let now = 0;
    const limiter = new FailureLimiter(3, 1000, () => now, 100);
    for (let i = 0; i < 50; i++) limiter.recordFailure(`old-${i}`);
    now = 600;
    for (let i = 0; i < 10; i++) limiter.recordFailure(`new-${i}`);
    now = 1000;
    limiter.recordFailure('latest');
    expect(limiter.size).toBe(11);
  });

  it('a client whose window restarts moves behind older ones, so they still expire', () => {
    let now = 0;
    const limiter = new FailureLimiter(3, 1000, () => now, 100);
    limiter.recordFailure('a');
    now = 500;
    limiter.recordFailure('b');
    now = 1200; // a's window is over; it starts again, newer than b
    for (let i = 0; i < 3; i++) limiter.recordFailure('a');
    now = 1600; // b expires and goes; a is still blocked
    limiter.recordFailure('c');
    expect(limiter.size).toBe(2);
    expect(limiter.isBlocked('a')).toBe(true);
  });
});

describe('session cookie behind a TLS-terminating proxy', () => {
  it('is Secure when a trusted proxy says the browser used HTTPS', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY, trustedProxyIps: ['10.0.0.2'] });
    const res = await ctx.app.request(
      '/api/v1/auth/session',
      unlock(API_KEY, { 'X-Forwarded-Proto': 'https' }),
      fromPeer('10.0.0.2')
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toMatch(/;\s*Secure/i);
  });

  it('ignores X-Forwarded-Proto from anyone else', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY, trustedProxyIps: ['10.0.0.2'] });
    const res = await ctx.app.request(
      '/api/v1/auth/session',
      unlock(API_KEY, { 'X-Forwarded-Proto': 'https' }),
      fromPeer('192.168.1.50')
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).not.toMatch(/;\s*Secure/i);
  });
});

describe('browser security headers', () => {
  it('limit framing to PairBasket itself and turn off content sniffing', async () => {
    const ctx = createTestServer();
    for (const url of ['/api/health', '/api/v1/devices', '/api/v1/nope']) {
      const res = await ctx.app.request(url);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
      expect(res.headers.get('referrer-policy')).toBe('same-origin');
    }
  });

  it('FRAME_ANCESTORS adds trusted dashboards', async () => {
    process.env.FRAME_ANCESTORS = 'http://homeassistant.local:8123, https://*.mydomain.com';
    try {
      const ctx = createTestServer();
      const res = await ctx.app.request('/api/health');
      expect(res.headers.get('content-security-policy')).toBe(
        "frame-ancestors 'self' http://homeassistant.local:8123 https://*.mydomain.com"
      );
    } finally {
      delete process.env.FRAME_ANCESTORS;
    }
  });

  it('FRAME_ANCESTORS with junk that could inject into the header stops the server starting', () => {
    process.env.FRAME_ANCESTORS = 'http://homeassistant.local:8123, *, https://x.com;sandbox, javascript:alert(1)';
    try {
      expect(() => createTestServer()).toThrow(
        /FRAME_ANCESTORS has entries that aren't origins: \*, https:\/\/x\.com;sandbox, javascript:alert\(1\)/
      );
    } finally {
      delete process.env.FRAME_ANCESTORS;
    }
  });
});

describe('server proof for the mobile app', () => {
  const proofRequest = (nonce: string) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nonce }),
  });

  it('answers without credentials with an HMAC only the key holder can make', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    const nonce = 'a1B2c3D4e5F6g7H8i9J0';
    const res = await ctx.app.request('/api/v1/auth/proof', proofRequest(nonce));
    expect(res.status).toBe(200);
    const { proof } = (await res.json()) as { proof: string };
    const expected = crypto.createHmac('sha256', API_KEY).update(`pairbasket-server-proof:v1:${nonce}`).digest('hex');
    expect(proof).toBe(expected);
  });

  it('never produces something usable as a session token', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    const expiresAt = String(Date.now() + 60_000);
    // Even asked to sign a session-shaped message, the label keeps the MAC different.
    const res = await ctx.app.request('/api/v1/auth/proof', proofRequest(`session${expiresAt}`));
    const { proof } = (await res.json()) as { proof: string };
    const devices = await ctx.app.request('/api/v1/devices', {
      headers: { Cookie: `pairbasket_session=${expiresAt}.${proof}` },
    });
    expect(devices.status).toBe(401);
  });

  it('rejects odd nonces and says when no key is set', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    expect((await ctx.app.request('/api/v1/auth/proof', proofRequest('short'))).status).toBe(400);
    const open = createTestServer({ authMode: 'none' });
    expect((await open.app.request('/api/v1/auth/proof', proofRequest('a1B2c3D4e5F6g7H8i9J0'))).status).toBe(409);
  });
});

describe('vault.json mirror', () => {
  it('a failed write is logged and cleaned up, and never ends the server', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-mirror-'));
    tempDirs.push(dir);
    // vault.json can't replace a folder that has something in it.
    const blocked = path.join(dir, 'vault.json');
    fs.mkdirSync(blocked);
    fs.writeFileSync(path.join(blocked, 'keep'), '');
    const ctx = createTestServer({ mirrorPath: blocked, autoJsonMirror: true });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      // Someone waiting for it (shutdown) is told.
      await expect(ctx.mirror.flushNow()).rejects.toThrow();
      expect(fs.existsSync(`${blocked}.tmp`)).toBe(false);
      logged.mockClear();

      // After a change nobody waits: the write fails quietly, and is only logged.
      const res = await ctx.app.request('/api/v1/areas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Garage' }),
      });
      expect(res.status).toBe(201);
      await vi.waitFor(
        () => {
          expect(logged).toHaveBeenCalledWith('[VaultMirror] Failed to write vault.json:', expect.anything());
        },
        { timeout: 2000, interval: 25 }
      );
      expect(unhandled).toEqual([]);
      expect(fs.existsSync(`${blocked}.tmp`)).toBe(false);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      logged.mockRestore();
    }
  });
});

describe('changes sent by another website', () => {
  const HOST = '192.168.1.20:3000';
  const from = (headers: Record<string, string>) => ({ headers: { Host: HOST, ...headers } });
  const newArea = (headers: Record<string, string>) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Host: HOST, ...headers },
    body: JSON.stringify({ name: `Area ${Math.random()}` }),
  });

  it('with no key (AUTH_MODE=none), another site can’t make changes, but the app and scripts can', async () => {
    const ctx = createTestServer({ authMode: 'none' });
    // A form or bodiless POST from a page elsewhere (no preflight needed for these).
    const crossSite = await ctx.app.request('/api/v1/backups/now', {
      method: 'POST',
      ...from({ 'Sec-Fetch-Site': 'cross-site' }),
    });
    expect(crossSite.status).toBe(403);
    expect(((await crossSite.json()) as { error: { code: string } }).error.code).toBe('CROSS_SITE_REQUEST');
    // Another app on this address, another port: same site, not the same page.
    expect((await ctx.app.request('/api/v1/areas', newArea({ 'Sec-Fetch-Site': 'same-site' }))).status).toBe(403);
    // A browser without Sec-Fetch-Site: its Origin has to be this address.
    expect((await ctx.app.request('/api/v1/areas', newArea({ Origin: 'https://evil.example' }))).status).toBe(403);
    expect((await ctx.app.request('/api/v1/areas', newArea({ Origin: 'null' }))).status).toBe(403);

    // The web app itself, an older browser on this page, and a script.
    expect((await ctx.app.request('/api/v1/areas', newArea({ 'Sec-Fetch-Site': 'same-origin' }))).status).toBe(201);
    expect((await ctx.app.request('/api/v1/areas', newArea({ Origin: `http://${HOST}` }))).status).toBe(201);
    expect((await ctx.app.request('/api/v1/areas', newArea({}))).status).toBe(201);
    // Behind a proxy, the address the browser used.
    expect(
      (
        await ctx.app.request(
          '/api/v1/areas',
          newArea({ Origin: 'https://vault.example.com', 'X-Forwarded-Host': 'vault.example.com' })
        )
      ).status
    ).toBe(201);
    // Reads are left alone: the site that asked can't see the answer.
    expect((await ctx.app.request('/api/v1/areas', from({ 'Sec-Fetch-Site': 'cross-site' }))).status).toBe(200);
  });

  it('a key in the Authorization header is never another site’s doing; a session cookie can be', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    const viaHeader = await ctx.app.request(
      '/api/v1/areas',
      newArea({ Authorization: `Bearer ${API_KEY}`, 'Sec-Fetch-Site': 'cross-site' })
    );
    expect(viaHeader.status).toBe(201);

    const unlocked = await ctx.app.request('/api/v1/auth/session', unlock(API_KEY));
    const cookie = unlocked.headers.get('set-cookie')!.split(';')[0]!;
    expect(
      (await ctx.app.request('/api/v1/areas', newArea({ Cookie: cookie, 'Sec-Fetch-Site': 'same-site' }))).status
    ).toBe(403);
    expect(
      (await ctx.app.request('/api/v1/areas', newArea({ Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' }))).status
    ).toBe(201);
  });

  it('rotating the API key reissues the requesting browser’s session cookie and signs out others', async () => {
    const ctx = createTestServer({ authMode: 'apikey', apiKey: API_KEY });
    const browserA = (await ctx.app.request('/api/v1/auth/session', unlock(API_KEY))).headers
      .get('set-cookie')!
      .split(';')[0]!;
    const browserB = (await ctx.app.request('/api/v1/auth/session', unlock(API_KEY))).headers
      .get('set-cookie')!
      .split(';')[0]!;

    const rotated = await ctx.app.request('/api/v1/settings', {
      method: 'PATCH',
      headers: { Cookie: browserA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rotateApiKey: true }),
    });
    expect(rotated.status).toBe(200);
    const body = (await rotated.json()) as { apiKey?: string };
    expect(body.apiKey).toMatch(/^pb_/);
    const renewedA = rotated.headers.get('set-cookie')?.split(';')[0];
    expect(renewedA).toBeTruthy();

    expect((await ctx.app.request('/api/v1/settings', { headers: { Cookie: renewedA! } })).status).toBe(200);
    expect((await ctx.app.request('/api/v1/settings', { headers: { Cookie: browserB } })).status).toBe(401);
  });
});
