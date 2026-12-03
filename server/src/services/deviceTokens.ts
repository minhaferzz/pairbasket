import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { newId } from '../utils/id.js';

/**
 * Keys for single phones. Each is `pbd.<id>.<secret>`: the id finds the row, and only a
 * SHA-256 of the secret is stored, so a copy of the database can't be used to sign in.
 *
 * A phone gets one when it connects (with the main key, from the web app's QR), keeps it in
 * place of the main key, and can be cut off from Settings › Phones by deleting it.
 */
export const DEVICE_TOKEN_PREFIX = 'pbd.';

/**
 * A one-time pairing code, shown as a QR in Settings › Phones. A phone that scans
 * it can check the server's proof with it and trade it for a key of its own, once, within
 * PAIRING_TTL_MS. It opens nothing else, and the main key never leaves the server.
 */
export const PAIRING_CODE_PREFIX = 'pbp.';
export const PAIRING_TTL_MS = 10 * 60 * 1000;

/** How often a key's "last used" is written: no more than once a minute per key. */
const TOUCH_EVERY_MS = 60_000;

export interface DeviceTokenInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export const sha256Hex = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

/** The id and secret in a phone's key or a pairing code (by its prefix), or null when it isn't one. */
export function parseDeviceToken(token: string, prefix = DEVICE_TOKEN_PREFIX): { id: string; secret: string } | null {
  if (!token.startsWith(prefix)) return null;
  const [id, secret] = token.slice(prefix.length).split('.');
  return id && secret ? { id, secret } : null;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export class DeviceTokenService {
  private readonly touched = new Map<string, number>();
  /** Pairing codes not yet used, by id: kept in memory only, as they last minutes. */
  private readonly pairing = new Map<string, { secretHash: string; expiresAt: number }>();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Makes a key for a phone. The full key is returned only here, once. A name another phone
   * already has gets a number ("iPhone 15 (2)"), so two of the same model can be told apart.
   */
  create(requestedName: string): DeviceTokenInfo & { token: string } {
    const name = this.unusedName(requestedName);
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

  /** Gives a phone a name of the user's choosing. Null when there's no such key. */
  rename(id: string, name: string): DeviceTokenInfo | null {
    if (this.sqlite.prepare('UPDATE device_tokens SET name = ? WHERE id = ?').run(name, id).changes === 0) return null;
    return this.sqlite
      .prepare('SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM device_tokens WHERE id = ?')
      .get(id) as DeviceTokenInfo;
  }

  /** The name, or the name with the first number no other phone has: "iPhone 15 (2)". */
  private unusedName(name: string): string {
    const taken = new Set(
      (this.sqlite.prepare('SELECT name FROM device_tokens').all() as { name: string }[]).map((r) => r.name)
    );
    if (!taken.has(name)) return name;
    for (let n = 2; ; n++) {
      const suffix = ` (${n})`;
      // Still within the 100 characters a name may have.
      const candidate = `${name.slice(0, 100 - suffix.length)}${suffix}`;
      if (!taken.has(candidate)) return candidate;
    }
  }

  /** Cuts a phone off. Returns whether there was such a key. */
  revoke(id: string): boolean {
    return this.sqlite.prepare('DELETE FROM device_tokens WHERE id = ?').run(id).changes > 0;
  }

  /**
   * The stored hash of a key's or a live pairing code's secret: what the server's proof for
   * that phone is keyed with.
   */
  secretHash(id: string): string | null {
    return this.livePairing(id)?.secretHash ?? this.phoneKeyHash(id);
  }

  /** The stored hash of a phone key's secret. Pairing codes aren't in here: they aren't keys. */
  private phoneKeyHash(id: string): string | null {
    return (
      (
        this.sqlite.prepare('SELECT secret_hash AS hash FROM device_tokens WHERE id = ?').get(id) as
          | { hash: string }
          | undefined
      )?.hash ?? null
    );
  }

  /** Makes a pairing code for the QR. The full code is returned only here. */
  createPairing(): { code: string; expiresAt: string } {
    const now = this.now();
    for (const [id, p] of this.pairing) if (p.expiresAt <= now) this.pairing.delete(id);
    const id = newId();
    const secret = crypto.randomBytes(32).toString('base64url');
    const expiresAt = now + PAIRING_TTL_MS;
    this.pairing.set(id, { secretHash: sha256Hex(secret), expiresAt });
    return { code: `${PAIRING_CODE_PREFIX}${id}.${secret}`, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** Ends a pairing code before it's used: the QR was cancelled or closed. */
  endPairing(id: string): void {
    this.pairing.delete(id);
  }

  private livePairing(id: string) {
    const p = this.pairing.get(id);
    if (!p) return null;
    if (p.expiresAt <= this.now()) {
      this.pairing.delete(id);
      return null;
    }
    return p;
  }

  /**
   * Uses up a pairing code: true once for a live, matching code. A wrong secret doesn't use
   * it up, so a guess can't spoil the real one.
   */
  usePairing(code: string): boolean {
    const parsed = parseDeviceToken(code, PAIRING_CODE_PREFIX);
    if (!parsed) return false;
    const p = this.livePairing(parsed.id);
    if (!p || !timingSafeEqualHex(sha256Hex(parsed.secret), p.secretHash)) return false;
    this.pairing.delete(parsed.id);
    return true;
  }

  /**
   * Checks a phone's key. 'revoked' when its id isn't known (deleted in Settings), so the
   * phone can say so instead of a generic refusal.
   */
  verify(token: string): 'ok' | 'revoked' | 'invalid' {
    const parsed = parseDeviceToken(token);
    if (!parsed) return 'invalid';
    // Only phone keys: a pairing code given a phone key's prefix must not pass as one.
    const hash = this.phoneKeyHash(parsed.id);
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
