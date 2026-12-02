import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { newId } from '../utils/id.js';

/**
 * Keys for single phones. Each is `pbd.<id>.<secret>`: the id finds the row, and only a
 * SHA-256 of the secret is stored, so a copy of the database can't be used to sign in.
 *
 * A phone gets one when it connects (with the main key, from the web app's QR), keeps it in
 * place of the main key, and can be cut off from Settings › Mobile app & API by deleting it.
 */
export const DEVICE_TOKEN_PREFIX = 'pbd.';

/** How often a key's "last used" is written: no more than once a minute per key. */
const TOUCH_EVERY_MS = 60_000;

export interface DeviceTokenInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export const sha256Hex = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

/** The id and secret in a phone's key, or null when it isn't one. */
export function parseDeviceToken(token: string): { id: string; secret: string } | null {
  if (!token.startsWith(DEVICE_TOKEN_PREFIX)) return null;
  const [id, secret] = token.slice(DEVICE_TOKEN_PREFIX.length).split('.');
  return id && secret ? { id, secret } : null;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export class DeviceTokenService {
  private readonly touched = new Map<string, number>();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly now: () => number = Date.now
  ) {}

  /** Makes a key for a phone. The full key is returned only here, once. */
  create(name: string): DeviceTokenInfo & { token: string } {
    const id = newId();
    const secret = crypto.randomBytes(32).toString('base64url');
    const createdAt = new Date(this.now()).toISOString();
    this.sqlite
      .prepare('INSERT INTO device_tokens (id, name, secret_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(id, name, sha256Hex(secret), createdAt);
    return { id, name, createdAt, lastUsedAt: null, token: `${DEVICE_TOKEN_PREFIX}${id}.${secret}` };
  }

  list(): DeviceTokenInfo[] {
    return this.sqlite
      .prepare(
        'SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM device_tokens ORDER BY created_at DESC'
      )
      .all() as DeviceTokenInfo[];
  }

  /** Cuts a phone off. Returns whether there was such a key. */
  revoke(id: string): boolean {
    return this.sqlite.prepare('DELETE FROM device_tokens WHERE id = ?').run(id).changes > 0;
  }

  /** The stored hash of a key's secret: what server proofs for that phone are keyed with. */
  secretHash(id: string): string | null {
    return (
      (this.sqlite.prepare('SELECT secret_hash AS hash FROM device_tokens WHERE id = ?').get(id) as
        | { hash: string }
        | undefined)?.hash ?? null
    );
  }

  /**
   * Checks a phone's key. 'revoked' when its id isn't known (deleted in Settings), so the
   * phone can say so instead of a generic refusal.
   */
  verify(token: string): 'ok' | 'revoked' | 'invalid' {
    const parsed = parseDeviceToken(token);
    if (!parsed) return 'invalid';
    const hash = this.secretHash(parsed.id);
    if (!hash) return 'revoked';
    if (!timingSafeEqualHex(sha256Hex(parsed.secret), hash)) return 'invalid';
    const now = this.now();
    if (now - (this.touched.get(parsed.id) ?? 0) >= TOUCH_EVERY_MS) {
      this.touched.set(parsed.id, now);
      this.sqlite
        .prepare('UPDATE device_tokens SET last_used_at = ? WHERE id = ?')
        .run(new Date(now).toISOString(), parsed.id);
    }
    return 'ok';
  }
}
