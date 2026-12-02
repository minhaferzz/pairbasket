import type { Connection } from './api';

/** Matches the server's label (server/src/middleware/auth.ts, SERVER_PROOF_LABEL). */
export const SERVER_PROOF_LABEL = 'pairbasket-server-proof:v1:';

export type RouteName = 'home' | 'away';

export interface Route {
  name: RouteName;
  url: string;
}

export interface FindResult {
  route: Route | null;
  /**
   * Something answered at an address but couldn't prove it holds the key: another device at
   * the same address on someone else's network, or this vault with a rotated key.
   */
  unrecognized: boolean;
  /** Something answered but has no proof endpoint: a PairBasket server older than this app. */
  outdated: boolean;
  /** The server said this phone's own key was revoked (Settings › Phones). */
  revoked?: boolean;
}

/**
 * A phone's own key (`pbd.<id>.<secret>`) or a one-time pairing code from the web app's QR
 * (`pbp.<id>.<secret>`), as opposed to the main API key. The server proves itself to either
 * with the hash of the secret.
 */
export function phoneKeyParts(key: string): { id: string; secret: string } | null {
  if (!key.startsWith('pbd.') && !key.startsWith('pbp.')) return null;
  const [id, secret] = key.slice(4).split('.');
  return id && secret ? { id, secret } : null;
}

/** Whether this is a phone's own key already (not a pairing code or the main key). */
export const isPhoneKey = (key: string) => key.startsWith('pbd.') && phoneKeyParts(key) !== null;

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export type Digest = (data: Uint8Array) => Promise<Uint8Array>;

/** HMAC-SHA256 from a plain SHA-256 function (RFC 2104), as lowercase hex. */
export async function hmacSha256Hex(key: string, message: string, sha256: Digest): Promise<string> {
  const enc = new TextEncoder();
  let k: Uint8Array = enc.encode(key);
  if (k.length > 64) k = await sha256(k);
  const block = new Uint8Array(64);
  block.set(k);
  const inner = new Uint8Array(64);
  const outer = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    inner[i] = block[i]! ^ 0x36;
    outer[i] = block[i]! ^ 0x5c;
  }
  const msg = enc.encode(message);
  const innerHash = await sha256(concat(inner, msg));
  const mac = await sha256(concat(outer, innerHash));
  return [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export function nonceFrom(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The addresses to try, each with how long to wait for it: home briefly (it answers fast when
 * you're there), the away address for longer.
 */
export function candidates(connection: Connection): (Route & { timeoutMs: number })[] {
  const list: (Route & { timeoutMs: number })[] = [{ name: 'home', url: connection.serverUrl, timeoutMs: 1500 }];
  if (connection.awayUrl) list.push({ name: 'away', url: connection.awayUrl, timeoutMs: 8000 });
  return list;
}

/** How long home gets, from the start, to answer too once the away address has proved itself. */
export const HOME_GRACE_MS = 1000;

type Check = { route: Route } | { route: null; reason: 'revoked' | 'outdated' | 'unrecognized' | 'unreachable' };

/**
 * Finds the address where this vault answers, without sending the key anywhere: each
 * candidate is asked to prove it holds the key (an HMAC of a fresh nonce), and only one that
 * does is used. Home and away are asked at once. Home is preferred: when away proves itself
 * first, home still has until HOME_GRACE_MS after the start to do the same; when home has
 * already failed, away is used straight away. Returns null when none could be reached or
 * proved itself.
 */
export async function findServer(
  connection: Connection,
  deps: { fetchImpl: typeof fetch; sha256: Digest; randomBytes: (n: number) => Uint8Array; homeGraceMs?: number }
): Promise<FindResult> {
  // With a phone's own key, the server keys its proof with the SHA-256 of the key's secret
  // (all it stores); with the main key, with the key itself.
  const phoneKey = phoneKeyParts(connection.apiKey);
  const proofKey = phoneKey ? hex(await deps.sha256(new TextEncoder().encode(phoneKey.secret))) : connection.apiKey;
  const started = Date.now();
  const list = candidates(connection);
  const controllers = list.map(() => new AbortController());
  const timers = list.map((c, i) => setTimeout(() => controllers[i]!.abort(), c.timeoutMs));
  const settled: Check[] = [];

  const check = async (c: Route, signal: AbortSignal): Promise<Check> => {
    const nonce = nonceFrom(deps.randomBytes(16));
    try {
      const res = await deps.fetchImpl(`${c.url}/api/v1/auth/proof`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(phoneKey ? { nonce, tokenId: phoneKey.id } : { nonce }),
        signal,
      });
      if (!res.ok) {
        const code = await res
          .json()
          .then((b: { error?: { code?: string } }) => b.error?.code)
          .catch(() => undefined);
        if (code === 'KEY_REVOKED') return { route: null, reason: 'revoked' };
        return { route: null, reason: res.status === 404 ? 'outdated' : 'unrecognized' };
      }
      const { proof } = (await res.json()) as { proof?: unknown };
      const expected = await hmacSha256Hex(proofKey, `${SERVER_PROOF_LABEL}${nonce}`, deps.sha256);
      if (typeof proof === 'string' && proof === expected) return { route: { name: c.name, url: c.url } };
      return { route: null, reason: 'unrecognized' };
    } catch {
      return { route: null, reason: 'unreachable' };
    }
  };
  const checks = list.map((c, i) =>
    check(c, controllers[i]!.signal).then((r) => {
      settled.push(r);
      return r;
    })
  );

  /** The result, with what the addresses that failed said about themselves. */
  const result = (route: Route | null): FindResult => {
    const says = (reason: string) => settled.some((r) => r.route === null && r.reason === reason);
    const revoked = says('revoked');
    return { route, unrecognized: says('unrecognized'), outdated: says('outdated'), ...(revoked ? { revoked } : {}) };
  };

  try {
    const [home, away] = checks;
    if (!away) return result((await home!).route);
    const first = await Promise.race([
      home!.then((r) => ({ from: 'home', r })),
      away.then((r) => ({ from: 'away', r })),
    ]);
    if (first.from === 'home') {
      if (first.r.route) return result(first.r.route);
      return result((await away).route);
    }
    if (!first.r.route) return result((await home!).route);
    // Away proved itself first: home gets what's left of its grace to do the same.
    const grace = Math.max(0, (deps.homeGraceMs ?? HOME_GRACE_MS) - (Date.now() - started));
    const homeInTime = await Promise.race([home!, new Promise<null>((done) => setTimeout(() => done(null), grace))]);
    return result(homeInTime?.route ?? first.r.route);
  } finally {
    timers.forEach(clearTimeout);
    // The address not used needn't keep waiting.
    controllers.forEach((c) => c.abort());
  }
}
