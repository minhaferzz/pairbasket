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

/** Home first with a short wait (it answers fast when you're there), then the away address. */
export function candidates(connection: Connection): (Route & { timeoutMs: number })[] {
  const list: (Route & { timeoutMs: number })[] = [{ name: 'home', url: connection.serverUrl, timeoutMs: 1500 }];
  if (connection.awayUrl) list.push({ name: 'away', url: connection.awayUrl, timeoutMs: 8000 });
  return list;
}

/**
 * Finds the address where this vault answers, without sending the key anywhere: each
 * candidate is asked to prove it holds the key (an HMAC of a fresh nonce), and only one that
 * does is used. Returns null when none could be reached or proved itself.
 */
export async function findServer(
  connection: Connection,
  deps: { fetchImpl: typeof fetch; sha256: Digest; randomBytes: (n: number) => Uint8Array }
): Promise<FindResult> {
  let unrecognized = false;
  let outdated = false;
  let revoked = false;
  // With a phone's own key, the server keys its proof with the SHA-256 of the key's secret
  // (all it stores); with the main key, with the key itself.
  const phoneKey = phoneKeyParts(connection.apiKey);
  const proofKey = phoneKey ? hex(await deps.sha256(new TextEncoder().encode(phoneKey.secret))) : connection.apiKey;
  for (const c of candidates(connection)) {
    const nonce = nonceFrom(deps.randomBytes(16));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), c.timeoutMs);
    try {
      const res = await deps.fetchImpl(`${c.url}/api/v1/auth/proof`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(phoneKey ? { nonce, tokenId: phoneKey.id } : { nonce }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const code = await res
          .json()
          .then((b: { error?: { code?: string } }) => b.error?.code)
          .catch(() => undefined);
        if (code === 'KEY_REVOKED') revoked = true;
        else if (res.status === 404) outdated = true;
        else unrecognized = true;
        continue;
      }
      const { proof } = (await res.json()) as { proof?: unknown };
      const expected = await hmacSha256Hex(proofKey, `${SERVER_PROOF_LABEL}${nonce}`, deps.sha256);
      if (typeof proof === 'string' && proof === expected) {
        return { route: { name: c.name, url: c.url }, unrecognized, outdated, ...(revoked ? { revoked } : {}) };
      }
      unrecognized = true;
    } catch {
      // unreachable from here: try the next address
    } finally {
      clearTimeout(timer);
    }
  }
  return { route: null, unrecognized, outdated, ...(revoked ? { revoked } : {}) };
}
