import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { SERVER_PROOF_LABEL, candidates, findServer, hmacSha256Hex } from '../src/lib/route';

const sha256 = async (data: Uint8Array) => new Uint8Array(crypto.createHash('sha256').update(data).digest());
const randomBytes = (n: number) => new Uint8Array(crypto.randomBytes(n));
const KEY = 'mv_test-key-long-enough-to-be-real';
const HOME = 'http://192.168.1.20:8484';
const AWAY = 'http://tower.tail1234.ts.net:8484';

/** A server at `url` that holds `key` (or none, for a stranger's device), or doesn't answer. */
function network(servers: Record<string, string | null | 'down'>) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    const base = Object.keys(servers).find((s) => url.startsWith(s));
    const holder = base ? servers[base] : 'down';
    if (holder === 'down' || holder === undefined) throw new TypeError('Network request failed');
    const { nonce } = JSON.parse(String(init.body)) as { nonce: string };
    const proof = holder
      ? crypto.createHmac('sha256', holder).update(`${SERVER_PROOF_LABEL}${nonce}`).digest('hex')
      : 'f'.repeat(64);
    return new Response(JSON.stringify({ proof }), { status: 200 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

describe('hmacSha256Hex', () => {
  it('matches Node’s HMAC-SHA256, short and long keys alike', async () => {
    for (const key of [KEY, 'k'.repeat(100)]) {
      const expected = crypto.createHmac('sha256', key).update('hello').digest('hex');
      expect(await hmacSha256Hex(key, 'hello', sha256)).toBe(expected);
    }
  });
});

describe('findServer', () => {
  it('uses the home address when the vault answers there', async () => {
    const { fetchImpl } = network({ [HOME]: KEY, [AWAY]: KEY });
    const result = await findServer(
      { serverUrl: HOME, apiKey: KEY, awayUrl: AWAY },
      { fetchImpl, sha256, randomBytes }
    );
    expect(result.route).toEqual({ name: 'home', url: HOME });
  });

  it('falls back to the away address when home can’t be reached', async () => {
    const { fetchImpl } = network({ [HOME]: 'down', [AWAY]: KEY });
    const result = await findServer(
      { serverUrl: HOME, apiKey: KEY, awayUrl: AWAY },
      { fetchImpl, sha256, randomBytes }
    );
    expect(result.route).toEqual({ name: 'away', url: AWAY });
  });

  it('skips a stranger’s device at the home address and never sends it the key', async () => {
    const { fetchImpl, calls } = network({ [HOME]: null, [AWAY]: KEY });
    const result = await findServer(
      { serverUrl: HOME, apiKey: KEY, awayUrl: AWAY },
      { fetchImpl, sha256, randomBytes }
    );
    expect(result).toEqual({ route: { name: 'away', url: AWAY }, unrecognized: true, outdated: false });
    for (const call of calls) {
      expect(JSON.stringify(call)).not.toContain(KEY);
      expect(call.headers.Authorization).toBeUndefined();
    }
  });

  it('reports a key the vault no longer accepts', async () => {
    const { fetchImpl } = network({ [HOME]: 'rotated-key' });
    const result = await findServer({ serverUrl: HOME, apiKey: KEY }, { fetchImpl, sha256, randomBytes });
    expect(result).toEqual({ route: null, unrecognized: true, outdated: false });
  });

  it('reports nothing reachable as offline', async () => {
    const { fetchImpl } = network({});
    const result = await findServer(
      { serverUrl: HOME, apiKey: KEY, awayUrl: AWAY },
      { fetchImpl, sha256, randomBytes }
    );
    expect(result).toEqual({ route: null, unrecognized: false, outdated: false });
  });

  it('recognizes a server too old to have the proof endpoint', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":{}}', { status: 404 })) as unknown as typeof fetch;
    const result = await findServer({ serverUrl: HOME, apiKey: KEY }, { fetchImpl, sha256, randomBytes });
    expect(result).toEqual({ route: null, unrecognized: false, outdated: true });
  });

  it('tries home quickly and the away address with a normal wait', () => {
    const list = candidates({ serverUrl: HOME, apiKey: KEY, awayUrl: AWAY });
    expect(list.map((c) => [c.name, c.timeoutMs])).toEqual([
      ['home', 1500],
      ['away', 8000],
    ]);
  });
});

describe('findServer with a phone’s own key', () => {
  const secret = 'phone-secret-0123456789abcdefghijklmnopqrstu';
  const token = `pbd.key-1.${secret}`;
  const secretHash = crypto.createHash('sha256').update(secret).digest('hex');

  /** A server that knows this phone key (keyed by its hash), or says it was revoked. */
  function phoneServer(state: 'known' | 'revoked') {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { nonce: string; tokenId?: string };
      bodies.push(body);
      if (state === 'revoked') {
        return new Response(JSON.stringify({ error: { code: 'KEY_REVOKED', message: 'revoked' } }), { status: 404 });
      }
      const proof = crypto.createHmac('sha256', secretHash).update(`${SERVER_PROOF_LABEL}${body.nonce}`).digest('hex');
      return new Response(JSON.stringify({ proof }), { status: 200 });
    });
    return { fetchImpl: fetchImpl as unknown as typeof fetch, bodies };
  }

  it('sends the key’s id, never its secret, and checks the proof against the secret’s hash', async () => {
    const net = phoneServer('known');
    const found = await findServer(
      { serverUrl: HOME, apiKey: token },
      { fetchImpl: net.fetchImpl, sha256, randomBytes }
    );
    expect(found.route).toEqual({ name: 'home', url: HOME });
    expect(net.bodies[0]).toMatchObject({ tokenId: 'key-1' });
    expect(JSON.stringify(net.bodies)).not.toContain(secret);
  });

  it('says when the key was revoked, rather than taking it for another server', async () => {
    const net = phoneServer('revoked');
    const found = await findServer(
      { serverUrl: HOME, apiKey: token },
      { fetchImpl: net.fetchImpl, sha256, randomBytes }
    );
    expect(found).toMatchObject({ route: null, revoked: true, outdated: false, unrecognized: false });
  });
});

describe('findServer asks home and away at once', () => {
  /** Servers holding the key that answer after a delay, or never ('hang', until cancelled). */
  function timed(servers: Record<string, number | 'hang'>) {
    const cancelled: string[] = [];
    const fetchImpl = vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const base = Object.keys(servers).find((s) => url.startsWith(s))!;
          const signal = init.signal as AbortSignal;
          signal.addEventListener('abort', () => {
            cancelled.push(base);
            reject(new DOMException('Aborted', 'AbortError'));
          });
          const delay = servers[base]!;
          if (delay === 'hang') return;
          setTimeout(() => {
            const { nonce } = JSON.parse(String(init.body)) as { nonce: string };
            const proof = crypto.createHmac('sha256', KEY).update(`${SERVER_PROOF_LABEL}${nonce}`).digest('hex');
            resolve(new Response(JSON.stringify({ proof }), { status: 200 }));
          }, delay);
        })
    );
    return { fetchImpl: fetchImpl as unknown as typeof fetch, cancelled };
  }
  const both = { serverUrl: HOME, apiKey: KEY, awayUrl: AWAY };

  it('away from home, uses the away address after the short grace, not home’s full wait', async () => {
    const { fetchImpl, cancelled } = timed({ [HOME]: 'hang', [AWAY]: 10 });
    const start = Date.now();
    const result = await findServer(both, { fetchImpl, sha256, randomBytes, homeGraceMs: 100 });
    expect(result.route).toEqual({ name: 'away', url: AWAY });
    expect(Date.now() - start).toBeLessThan(600);
    // The home request doesn't keep going.
    expect(cancelled).toContain(HOME);
  });

  it('prefers home when it proves itself within the grace, even after away', async () => {
    const { fetchImpl } = timed({ [HOME]: 60, [AWAY]: 5 });
    const result = await findServer(both, { fetchImpl, sha256, randomBytes, homeGraceMs: 300 });
    expect(result.route).toEqual({ name: 'home', url: HOME });
  });

  it('keeps the away address when home answers only after the grace', async () => {
    const { fetchImpl } = timed({ [HOME]: 400, [AWAY]: 5 });
    const result = await findServer(both, { fetchImpl, sha256, randomBytes, homeGraceMs: 50 });
    expect(result.route).toEqual({ name: 'away', url: AWAY });
  });

  it('at home, uses home as soon as it answers, without waiting for away', async () => {
    const { fetchImpl, cancelled } = timed({ [HOME]: 5, [AWAY]: 'hang' });
    const start = Date.now();
    const result = await findServer(both, { fetchImpl, sha256, randomBytes });
    expect(result.route).toEqual({ name: 'home', url: HOME });
    expect(Date.now() - start).toBeLessThan(500);
    expect(cancelled).toContain(AWAY);
  });

  it('asks both at the same time', async () => {
    const { fetchImpl } = timed({ [HOME]: 'hang', [AWAY]: 'hang' });
    void findServer(both, { fetchImpl, sha256, randomBytes });
    await new Promise((done) => setTimeout(done, 20));
    expect(vi.mocked(fetchImpl).mock.calls.map(([url]) => url)).toEqual([
      `${HOME}/api/v1/auth/proof`,
      `${AWAY}/api/v1/auth/proof`,
    ]);
  });
});
