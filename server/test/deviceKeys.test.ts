import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { SERVER_PROOF_LABEL } from '../src/middleware/auth.js';

const MAIN_KEY = 'main-key-0123456789abcdefghij';
const tempDirs: string[] = [];
const contexts: ServerContext[] = [];

function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-keys-'));
  tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({
      dataDir: dir,
      dclLookupEnabled: false,
      autoJsonMirror: false,
      webDistDir: path.join(dir, 'no-web'),
      authMode: 'apikey',
      apiKey: MAIN_KEY,
    })
  );
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length) contexts.pop()!.close();
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

async function call(ctx: ServerContext, method: string, url: string, key: string | null, body?: unknown) {
  const headers: Record<string, string> = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await ctx.app.request(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

const hmac = (key: string, nonce: string) =>
  crypto.createHmac('sha256', key).update(`${SERVER_PROOF_LABEL}${nonce}`).digest('hex');

describe('phone keys', () => {
  it('are made with the main key, work like it, and show in the list', async () => {
    const ctx = server();
    const made = await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'iPhone 17 Pro' });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ name: 'iPhone 17 Pro', lastUsedAt: null });
    expect(made.body.token).toMatch(/^pbd\.[0-9a-f-]+\.[A-Za-z0-9_-]{40,}$/);

    expect((await call(ctx, 'GET', '/api/v1/meta', made.body.token)).status).toBe(200);
    const list = await call(ctx, 'GET', '/api/v1/auth/devices', MAIN_KEY);
    expect(list.body).toEqual([expect.objectContaining({ id: made.body.id, name: 'iPhone 17 Pro' })]);
    expect(list.body[0].lastUsedAt).toBeTruthy();
    // The secret is never stored or shown again.
    expect(JSON.stringify(list.body)).not.toContain(made.body.token.split('.')[2]);
  });

  it('number a name another phone already has', async () => {
    const ctx = server();
    const make = async (name: string) =>
      (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name })).body.name;
    expect(await make('iPhone 15')).toBe('iPhone 15');
    expect(await make('iPhone 15')).toBe('iPhone 15 (2)');
    expect(await make('iPhone 15')).toBe('iPhone 15 (3)');
    expect(await make('Pixel 9')).toBe('Pixel 9');
    // Still within 100 characters with the number.
    const long = 'x'.repeat(100);
    expect(await make(long)).toBe(long);
    expect(await make(long)).toBe(`${'x'.repeat(96)} (2)`);
  });

  it('can be renamed with the main key, keeping the key working', async () => {
    const ctx = server();
    const made = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'iPhone 15' })).body;
    const renamed = await call(ctx, 'PATCH', `/api/v1/auth/devices/${made.id}`, MAIN_KEY, { name: '  Kitchen iPad ' });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ id: made.id, name: 'Kitchen iPad', createdAt: made.createdAt });
    expect((await call(ctx, 'GET', '/api/v1/auth/devices', MAIN_KEY)).body[0].name).toBe('Kitchen iPad');
    expect((await call(ctx, 'GET', '/api/v1/meta', made.token)).status).toBe(200);

    expect((await call(ctx, 'PATCH', `/api/v1/auth/devices/${made.id}`, MAIN_KEY, { name: '   ' })).status).toBe(400);
    expect(
      (await call(ctx, 'PATCH', `/api/v1/auth/devices/${made.id}`, MAIN_KEY, { name: 'x'.repeat(101) })).status
    ).toBe(400);
    expect((await call(ctx, 'PATCH', '/api/v1/auth/devices/nope', MAIN_KEY, { name: 'Any' })).status).toBe(404);
    // Not by a phone, even itself.
    expect((await call(ctx, 'PATCH', `/api/v1/auth/devices/${made.id}`, made.token, { name: 'Mine' })).status).toBe(
      403
    );
  });

  it('can’t make, list or revoke keys themselves', async () => {
    const ctx = server();
    const { token } = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Phone' })).body;
    expect((await call(ctx, 'POST', '/api/v1/auth/devices', token, { name: 'Another' })).status).toBe(403);
    expect((await call(ctx, 'GET', '/api/v1/auth/devices', token)).status).toBe(403);
  });

  it('stop working once revoked, with a reason the phone can show', async () => {
    const ctx = server();
    const keep = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Kept' })).body;
    const lost = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Lost' })).body;
    expect((await call(ctx, 'DELETE', `/api/v1/auth/devices/${lost.id}`, MAIN_KEY)).status).toBe(200);
    const refused = await call(ctx, 'GET', '/api/v1/meta', lost.token);
    expect(refused.status).toBe(401);
    expect(refused.body.error.code).toBe('KEY_REVOKED');
    // The other phone and the main key are unaffected.
    expect((await call(ctx, 'GET', '/api/v1/meta', keep.token)).status).toBe(200);
    expect((await call(ctx, 'GET', '/api/v1/meta', MAIN_KEY)).status).toBe(200);
    expect((await call(ctx, 'DELETE', `/api/v1/auth/devices/${lost.id}`, MAIN_KEY)).status).toBe(404);
  });

  it('refuse a right id with a wrong secret', async () => {
    const ctx = server();
    const { id } = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Phone' })).body;
    const forged = await call(ctx, 'GET', '/api/v1/meta', `pbd.${id}.${'x'.repeat(43)}`);
    expect(forged.status).toBe(401);
    expect(forged.body.error.code).toBe('UNAUTHORIZED');
  });

  it('get a server proof keyed with the hash of their secret, which the phone can check', async () => {
    const ctx = server();
    const { id, token } = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Phone' })).body;
    const nonce = 'abcdefghijklmnop1234';
    const res = await call(ctx, 'POST', '/api/v1/auth/proof', null, { nonce, tokenId: id });
    const secretHash = crypto.createHash('sha256').update(token.split('.')[2]).digest('hex');
    expect(res.body.proof).toBe(hmac(secretHash, nonce));
    // The main key's proof is unchanged.
    expect((await call(ctx, 'POST', '/api/v1/auth/proof', null, { nonce })).body.proof).toBe(hmac(MAIN_KEY, nonce));

    await call(ctx, 'DELETE', `/api/v1/auth/devices/${id}`, MAIN_KEY);
    const gone = await call(ctx, 'POST', '/api/v1/auth/proof', null, { nonce, tokenId: id });
    expect(gone.status).toBe(404);
    expect(gone.body.error.code).toBe('KEY_REVOKED');
  });

  it('survive rotating the main key', async () => {
    const ctx = server();
    const { token } = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Phone' })).body;
    ctx.dbHandle.sqlite
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('api_key', 'rotated-key-0123456789abcdef')")
      .run();
    expect((await call(ctx, 'GET', '/api/v1/meta', MAIN_KEY)).status).toBe(401);
    expect((await call(ctx, 'GET', '/api/v1/meta', token)).status).toBe(200);
  });

  it('can revoke only themselves', async () => {
    const ctx = server();
    const mine = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Mine' })).body;
    const other = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Other' })).body;
    expect((await call(ctx, 'DELETE', `/api/v1/auth/devices/${other.id}`, mine.token)).status).toBe(403);
    expect((await call(ctx, 'DELETE', `/api/v1/auth/devices/${mine.id}`, mine.token)).status).toBe(200);
    expect((await call(ctx, 'GET', '/api/v1/meta', other.token)).status).toBe(200);
  });
});

describe('pairing codes', () => {
  it('are traded once for a phone key, and open nothing else', async () => {
    const ctx = server();
    const { code, expiresAt } = (await call(ctx, 'POST', '/api/v1/auth/pairing', MAIN_KEY)).body;
    expect(code).toMatch(/^pbp\./);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9 * 60 * 1000);

    expect((await call(ctx, 'GET', '/api/v1/meta', code)).status).toBe(401);
    expect((await call(ctx, 'GET', '/api/v1/devices', code)).status).toBe(401);

    const traded = await call(ctx, 'POST', '/api/v1/auth/devices', code, { name: 'Pixel 9' });
    expect(traded.status).toBe(201);
    expect((await call(ctx, 'GET', '/api/v1/meta', traded.body.token)).status).toBe(200);

    const again = await call(ctx, 'POST', '/api/v1/auth/devices', code, { name: 'Second try' });
    expect(again.status).toBe(401);
    expect(again.body.error.code).toBe('PAIRING_EXPIRED');
  });

  it('get a server proof, so the phone checks the server before trading the code', async () => {
    const ctx = server();
    const { code } = (await call(ctx, 'POST', '/api/v1/auth/pairing', MAIN_KEY)).body;
    const [, id, secret] = code.split('.');
    const nonce = 'abcdefghijklmnop1234';
    const res = await call(ctx, 'POST', '/api/v1/auth/proof', null, { nonce, tokenId: id });
    expect(res.body.proof).toBe(hmac(crypto.createHash('sha256').update(secret).digest('hex'), nonce));
  });

  it('stop working at once when ended, as when the QR is cancelled', async () => {
    const ctx = server();
    const { code } = (await call(ctx, 'POST', '/api/v1/auth/pairing', MAIN_KEY)).body;
    const [, id] = code.split('.');
    expect((await call(ctx, 'DELETE', `/api/v1/auth/pairing/${id}`, MAIN_KEY)).status).toBe(200);
    const late = await call(ctx, 'POST', '/api/v1/auth/devices', code, { name: 'Late' });
    expect(late.status).toBe(401);
    expect(late.body.error.code).toBe('PAIRING_EXPIRED');
    // Ending it again, or one that never was, is fine.
    expect((await call(ctx, 'DELETE', `/api/v1/auth/pairing/${id}`, MAIN_KEY)).status).toBe(200);
    // Only the web app can end one: not a pairing code itself, nor a phone key.
    const other = (await call(ctx, 'POST', '/api/v1/auth/pairing', MAIN_KEY)).body.code;
    const [, otherId] = other.split('.');
    expect((await call(ctx, 'DELETE', `/api/v1/auth/pairing/${otherId}`, other)).status).toBe(401);
    const { token } = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Phone' })).body;
    expect((await call(ctx, 'DELETE', `/api/v1/auth/pairing/${otherId}`, token)).status).toBe(403);
    expect((await call(ctx, 'POST', '/api/v1/auth/devices', other, { name: 'Real' })).status).toBe(201);
  });

  it('aren’t spoiled by a wrong guess, and can’t be made with a phone key', async () => {
    const ctx = server();
    const { code } = (await call(ctx, 'POST', '/api/v1/auth/pairing', MAIN_KEY)).body;
    const [, id] = code.split('.');
    expect(
      (await call(ctx, 'POST', '/api/v1/auth/devices', `pbp.${id}.${'x'.repeat(43)}`, { name: 'Guess' })).status
    ).toBe(401);
    expect((await call(ctx, 'POST', '/api/v1/auth/devices', code, { name: 'Real' })).status).toBe(201);

    const { token } = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Phone' })).body;
    expect((await call(ctx, 'POST', '/api/v1/auth/pairing', token)).status).toBe(403);
  });
});

describe('the vault id', () => {
  it('is made once and kept, so a phone can tell it’s the same vault', async () => {
    const ctx = server();
    const first = (await call(ctx, 'GET', '/api/v1/meta', MAIN_KEY)).body.vaultId;
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    const dataDir = ctx.config.dataDir;
    ctx.close();
    contexts.pop();
    const again = createPairBasketServer(
      loadConfig({
        dataDir,
        dclLookupEnabled: false,
        autoJsonMirror: false,
        webDistDir: path.join(dataDir, 'no-web'),
        authMode: 'apikey',
        apiKey: MAIN_KEY,
      })
    );
    contexts.push(again);
    expect((await call(again, 'GET', '/api/v1/meta', MAIN_KEY)).body.vaultId).toBe(first);
    // Another server is another vault.
    expect((await call(server(), 'GET', '/api/v1/meta', MAIN_KEY)).body.vaultId).not.toBe(first);
  });
});

describe('a pairing code given a phone key’s prefix', () => {
  it('opens nothing, and still works once for what it’s for', async () => {
    const ctx = server();
    const { code } = (await call(ctx, 'POST', '/api/v1/auth/pairing', MAIN_KEY)).body;
    const disguised = code.replace(/^pbp\./, 'pbd.');
    for (const url of ['/api/v1/meta', '/api/v1/devices', '/api/v1/export']) {
      expect((await call(ctx, 'GET', url, disguised)).status).toBe(401);
    }
    expect((await call(ctx, 'POST', '/api/v1/auth/devices', disguised, { name: 'Sneaky' })).status).toBe(401);
    // The real code is unaffected.
    expect((await call(ctx, 'POST', '/api/v1/auth/devices', code, { name: 'Phone' })).status).toBe(201);
  });
});

describe('a phone key', () => {
  it('can’t rotate, clear or change anything in server settings, but can read them', async () => {
    const ctx = server();
    const { token } = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Phone' })).body;
    for (const body of [{ rotateApiKey: true }, { clearApiKey: true }, { dclLookupEnabled: true }]) {
      const res = await call(ctx, 'PATCH', '/api/v1/settings', token, body);
      expect(res.status).toBe(403);
      expect(res.body.apiKey).toBeUndefined();
    }
    // The main key still works, unchanged.
    expect((await call(ctx, 'GET', '/api/v1/meta', MAIN_KEY)).status).toBe(200);
    const read = await call(ctx, 'GET', '/api/v1/settings', token);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ hasApiKey: true });
    expect(read.body.apiKey).toBeUndefined();
  });

  it('can download a backup’s vault (.json) but not the database copy, which holds the main key', async () => {
    const ctx = server();
    const { token } = (await call(ctx, 'POST', '/api/v1/auth/devices', MAIN_KEY, { name: 'Phone' })).body;
    const made = await call(ctx, 'POST', '/api/v1/backups/now', token);
    expect(made.status).toBe(200);
    const id = made.body.id;
    const download = (format: string, key: string) =>
      ctx.app.request(`/api/v1/backups/${id}/download?format=${format}`, {
        headers: { Authorization: `Bearer ${key}` },
      });
    expect((await download('json', token)).status).toBe(200);
    const db = await download('db', token);
    expect(db.status).toBe(403);
    expect(((await db.json()) as any).error.code).toBe('FORBIDDEN');
    expect((await download('db', MAIN_KEY)).status).toBe(200);
  });
});
