import { deriveManualCodeFromQr } from '@pairbasket/shared';
import { ipMatches } from '../src/middleware/auth.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const CHIP_MANUAL = '3497-011-2332';

const tempDirs: string[] = [];
const activeContexts: ServerContext[] = [];

function createTestServer(overrides: Parameters<typeof loadConfig>[0] = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-test-'));
  tempDirs.push(dir);
  const config = loadConfig({
    dataDir: dir,
    dclLookupEnabled: false,
    autoJsonMirror: true,
    webDistDir: path.join(dir, 'nonexistent-web-dist'),
    ...overrides,
  });
  const ctx = createPairBasketServer(config);
  activeContexts.push(ctx);
  return ctx;
}

/** Supplies the connection info `getConnInfo` reads, so proxy-mode tests have a real peer. */
function fromPeer(address: string) {
  return { incoming: { socket: { remoteAddress: address, remotePort: 54321, remoteFamily: 'IPv4' } } };
}

afterEach(() => {
  while (activeContexts.length > 0) {
    activeContexts.pop()!.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('PairBasket Server API', () => {
  it('documents every /api/v1 route in the OpenAPI spec, with auth declared', async () => {
    const ctx = createTestServer();
    const spec = (await (await ctx.app.request('/api/v1/openapi.json')).json()) as {
      security?: unknown[];
      paths: Record<string, Record<string, { security?: unknown[] }>>;
    };

    // Every route the app actually serves, middleware ('ALL') aside, must be in the document,
    // so a plain Hono route can't quietly drop out of what generated clients see.
    const served = ctx.app.routes
      .filter((r) => r.method !== 'ALL' && r.path.startsWith('/api/v1/') && r.path !== '/api/v1/openapi.json')
      .map((r) => ({ method: r.method.toLowerCase(), path: r.path.replace(/:(\w+)/g, '{$1}') }));
    expect(served.length).toBeGreaterThan(30); // guard against a vacuous pass
    const undocumented = served.filter((r) => !spec.paths[r.path]?.[r.method]);
    expect(undocumented).toEqual([]);

    expect(spec.paths['/api/v1/export']?.get).toBeDefined();
    expect(spec.paths['/api/v1/devices/{id}/images/{kind}']?.get).toBeDefined();

    expect(spec.security).toEqual([{ BearerAuth: [] }]);
    expect(spec.paths['/api/v1/auth/session']?.post?.security).toEqual([]);
    expect(spec.paths['/api/health']?.get?.security).toEqual([]);
  });

  it('serves health, OpenAPI 3.1 spec, and Scalar docs', async () => {
    const ctx = createTestServer();

    const health = await ctx.app.request('/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok' });

    const specRes = await ctx.app.request('/api/v1/openapi.json');
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/api/v1/devices']).toBeDefined();
    expect(spec.paths['/api/v1/parse']).toBeDefined();

    const docsRes = await ctx.app.request('/api/docs');
    expect(docsRes.status).toBe(200);
  });

  it('parses Matter payloads via POST /api/v1/parse and rejects invalid checksums with 422', async () => {
    const ctx = createTestServer();

    const okRes = await ctx.app.request('/api/v1/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: CHIP_QR }),
    });
    expect(okRes.status).toBe(200);
    const parsed = (await okRes.json()) as any;
    expect(parsed.code.protocol).toBe('matter');
    expect(parsed.code.manualCode).toBe(CHIP_MANUAL);
    expect(parsed.code.decoded.vendorId).toBe(65521);
    expect(parsed.code.decoded.productId).toBe(32768);
    expect(parsed.code.decoded.passcode).toBe(20202021);
    expect(parsed.duplicateDeviceId).toBeNull();

    const badRes = await ctx.app.request('/api/v1/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: '3497-011-2339' }),
    });
    expect(badRes.status).toBe(422);
    const errBody = (await badRes.json()) as any;
    expect(errBody.error.code).toBe('INVALID_PAIRING_CODE');
  });

  it('supports device CRUD, Unsorted inbox, duplicate 409, delta sync, and atomic vault.json mirror', async () => {
    const ctx = createTestServer();

    // Create unsorted device (no name, no area)
    const createRes = await ctx.app.request('/api/v1/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        codes: [{ payload: CHIP_QR }],
        tagNames: ['Thread', 'Home Assistant'],
        notes: 'Hold button 5s to reset.',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as any;
    expect(created.name).toBeNull();
    expect(created.codes).toHaveLength(1);
    expect(created.codes[0].manualCode).toBe(CHIP_MANUAL);
    expect(created.codes[0].decoded.discriminator).toBe(3840);
    expect(created.tags.map((t: any) => t.name)).toEqual(['Home Assistant', 'Thread']);

    // Duplicate payload returns 409
    const dupRes = await ctx.app.request('/api/v1/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codes: [{ payload: CHIP_MANUAL }] }),
    });
    expect(dupRes.status).toBe(409);

    // Unsorted filter finds it
    const unsortedRes = await ctx.app.request('/api/v1/devices?unsorted=true');
    expect((await unsortedRes.json()) as any[]).toHaveLength(1);

    // Flush atomic JSON mirror and verify file contents
    await ctx.mirror.flushNow();
    expect(fs.existsSync(ctx.config.mirrorPath)).toBe(true);
    const mirrorJson = JSON.parse(fs.readFileSync(ctx.config.mirrorPath, 'utf8'));
    expect(mirrorJson.schemaVersion).toBe(2);
    expect(mirrorJson.devices[0].codes[0]).toMatchObject({ protocol: 'matter', manualCode: CHIP_MANUAL });
    expect(mirrorJson.devices).toHaveLength(1);
    expect(mirrorJson.devices[0].vendorId).toBe(65521);

    // Meta endpoint reflects counts
    const meta = (await (await ctx.app.request('/api/v1/meta')).json()) as any;
    expect(meta.deviceCount).toBe(1);
    expect(meta.unsortedCount).toBe(1);
    // What this server can do, for apps to check rather than its version.
    expect(meta.features).toEqual(['externalIds']);
  });

  it('exports/imports JSON bundles and creates WAL-safe .backup() snapshots', async () => {
    const ctx1 = createTestServer();
    await ctx1.app.request('/api/v1/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Hallway Plug', codes: [{ payload: CHIP_MANUAL }] }),
    });

    const exportRes = await ctx1.app.request('/api/v1/export?format=json');
    expect(exportRes.status).toBe(200);
    const bundle = await exportRes.json();

    // Snapshot test
    const snapRes = await ctx1.app.request('/api/v1/backups/now', { method: 'POST' });
    expect(snapRes.status).toBe(200);
    const snap = (await snapRes.json()) as any;
    expect(snap.status).toBe('success');
    expect(fs.existsSync(path.join(ctx1.config.backupsDir, snap.filePath))).toBe(true);

    // Import into a second fresh vault
    const ctx2 = createTestServer();
    const dryRes = await ctx2.app.request('/api/v1/import?dryRun=true&strategy=skip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle),
    });
    expect(dryRes.status).toBe(200);
    expect(await dryRes.json()).toMatchObject({ dryRun: true, added: 1, skipped: 0 });
    expect((await (await ctx2.app.request('/api/v1/devices')).json()) as any[]).toHaveLength(0);

    const applyRes = await ctx2.app.request('/api/v1/import?dryRun=false&strategy=skip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle),
    });
    expect(applyRes.status).toBe(200);
    expect(await applyRes.json()).toMatchObject({ dryRun: false, added: 1 });
    expect((await (await ctx2.app.request('/api/v1/devices')).json()) as any[]).toHaveLength(1);
  });

  it('enforces proxy header auth and allows Bearer API Key bypass', async () => {
    const ctx = createTestServer({
      authMode: 'proxy',
      apiKey: 'test-secret-key',
      trustedProxyIps: ['10.1.1.0/24'],
    });

    const unauth = await ctx.app.request('/api/v1/meta');
    expect(unauth.status).toBe(401);

    const proxyOk = await ctx.app.request('/api/v1/meta', { headers: { 'Remote-User': 'minh' } }, fromPeer('10.1.1.1'));
    expect(proxyOk.status).toBe(200);

    const bearerOk = await ctx.app.request('/api/v1/meta', {
      headers: { Authorization: 'Bearer test-secret-key' },
    });
    expect(bearerOk.status).toBe(200);

    const badBearer = await ctx.app.request('/api/v1/meta', {
      headers: { Authorization: 'Bearer wrong-key' },
    });
    expect(badBearer.status).toBe(401);
  });

  it('rejects case-insensitive duplicate areas and categories with 409', async () => {
    const ctx = createTestServer();

    const r1 = await ctx.app.request('/api/v1/areas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Kitchen' }),
    });
    expect(r1.status).toBe(201);

    const rDup = await ctx.app.request('/api/v1/areas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'kitchen' }),
    });
    expect(rDup.status).toBe(409);

    // Seeded category "Lighting" should reject case-insensitive duplicate
    const cDup = await ctx.app.request('/api/v1/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'lighting' }),
    });
    expect(cDup.status).toBe(409);
  });

  it('supports bulk updating and bulk deleting multiple devices', async () => {
    const ctx = createTestServer();

    const areaRes = await ctx.app.request('/api/v1/areas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Office' }),
    });
    const area = (await areaRes.json()) as { id: string };

    const d1Res = await ctx.app.request('/api/v1/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Plug 1',
        codes: [{ payload: CHIP_MANUAL }],
        tagNames: ['ExistingTag'],
      }),
    });
    const d1 = (await d1Res.json()) as { id: string };

    const d2Manual = deriveManualCodeFromQr({ discriminator: 1024, passcode: 11223344 });
    const d2Res = await ctx.app.request('/api/v1/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Plug 2',
        codes: [{ payload: d2Manual }],
      }),
    });
    expect(d2Res.status).toBe(201);
    const d2 = (await d2Res.json()) as { id: string };

    const bulkRes = await ctx.app.request('/api/v1/devices/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: [d1.id, d2.id],
        areaId: area.id,
        categoryId: 'cat_plugs',
        addTags: ['Thread'],
      }),
    });
    expect(bulkRes.status).toBe(200);
    expect(await bulkRes.json()).toEqual({ updated: 2 });

    const d1After = (await (await ctx.app.request(`/api/v1/devices/${d1.id}`)).json()) as any;
    expect(d1After.name).toBe('Plug 1'); // untouched
    expect(d1After.areaId).toBe(area.id);
    expect(d1After.categoryId).toBe('cat_plugs');
    expect(d1After.tags.map((t: any) => t.name)).toEqual(['ExistingTag', 'Thread']);

    const delRes = await ctx.app.request('/api/v1/devices/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [d1.id, d2.id] }),
    });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: 2 });
    expect((await (await ctx.app.request('/api/v1/devices')).json()) as any[]).toHaveLength(0);
  });

  it('rejects stale area/category references with 422 instead of a foreign-key 500', async () => {
    const ctx = createTestServer();
    const postJson = (url: string, body: unknown, method = 'POST') =>
      ctx.app.request(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    // Create is rejected before the insert, so the payload stays free for the next create.
    expect((await postJson('/api/v1/devices', { codes: [{ payload: CHIP_QR }], areaId: 'ghost' })).status).toBe(422);

    const createRes = await postJson('/api/v1/devices', { codes: [{ payload: CHIP_QR }] });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as any;

    // Bulk edit against an area that was deleted in another session.
    const bulkRes = await postJson('/api/v1/devices/bulk', {
      ids: [created.id],
      areaId: 'deleted-in-another-tab',
    });
    expect(bulkRes.status).toBe(422);
    const bulkErr = (await bulkRes.json()) as any;
    expect(bulkErr.error.code).toBe('INVALID_REFERENCE');
    expect(bulkErr.error.message).not.toMatch(/FOREIGN KEY/i);
    expect(bulkErr.error.details).toEqual({ field: 'areaId', id: 'deleted-in-another-tab' });

    // The rejected bulk edit must not have written anything.
    const unchanged = (await (await ctx.app.request(`/api/v1/devices/${created.id}`)).json()) as any;
    expect(unchanged.areaId).toBeNull();
    expect(unchanged.updatedAt).toBe(created.updatedAt);

    // Single-device PATCH shares the same guard.
    expect((await postJson(`/api/v1/devices/${created.id}`, { categoryId: 'ghost' }, 'PATCH')).status).toBe(422);

    // Valid references still apply, and null still clears.
    const area = (await (await postJson('/api/v1/areas', { name: 'Kitchen' })).json()) as any;
    expect((await postJson('/api/v1/devices/bulk', { ids: [created.id], areaId: area.id })).status).toBe(200);
    expect(((await (await ctx.app.request(`/api/v1/devices/${created.id}`)).json()) as any).areaId).toBe(area.id);
    expect((await postJson('/api/v1/devices/bulk', { ids: [created.id], areaId: null })).status).toBe(200);
    expect(((await (await ctx.app.request(`/api/v1/devices/${created.id}`)).json()) as any).areaId).toBeNull();
  });

  it('keeps internal error detail out of responses and uses one error envelope throughout', async () => {
    const ctx = createTestServer();
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});

    // An unexpected failure must not hand the caller SQL, table names, or filesystem paths.
    vi.spyOn(ctx.dbHandle.sqlite, 'prepare').mockImplementationOnce(() => {
      throw new Error('SQLITE_ERROR: no such column: foo — /mnt/user/appdata/pairbasket.db');
    });
    const errRes = await ctx.app.request('/api/v1/devices');
    expect(errRes.status).toBe(500);
    const errBody = (await errRes.json()) as any;
    expect(errBody.error.code).toBe('INTERNAL_ERROR');
    expect(errBody.error.message).not.toMatch(/SQLITE_ERROR|no such column|appdata/);

    // ...but it is logged in full, correlated to the opaque id returned to the caller.
    const errorId = errBody.error.details.errorId as string;
    expect(errorId).toMatch(/^[0-9a-f-]{36}$/);
    expect(logs.mock.calls.map((call) => call.join(' ')).join('\n')).toContain(errorId);

    // A malformed body is the client's fault and keeps a 4xx rather than becoming a 500.
    const badJson = await ctx.app.request('/api/v1/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(badJson.status).toBeLessThan(500);
    expect(((await badJson.json()) as any).error.code).toBeTruthy();

    // Every error response uses the documented { error: { code, message } } envelope.
    const missingSnapshot = await ctx.app.request('/api/v1/backups/no-such-id/download?format=json');
    expect(missingSnapshot.status).toBe(404);
    expect((await missingSnapshot.json()) as any).toMatchObject({
      error: { code: 'NOT_FOUND', message: 'Snapshot file not found' },
    });

    logs.mockRestore();
  });

  it('renames a tag, and merges it into an existing tag of the new name', async () => {
    const ctx = createTestServer();
    const json = (method: string, body: unknown) => ({
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const create = async (code: string, tagNames: string[]) =>
      (await (
        await ctx.app.request(
          '/api/v1/devices',
          json('POST', { codes: [{ payload: code, protocol: 'homekit' }], tagNames })
        )
      ).json()) as any;
    const a = await create('482-91-357', ['Thred']);
    const b = await create('482-91-358', ['Thread']);
    const both = await create('482-91-359', ['Thred', 'Thread']);
    const tags = (await (await ctx.app.request('/api/v1/tags')).json()) as any[];
    const thred = tags.find((t) => t.name === 'Thred');
    const thread = tags.find((t) => t.name === 'Thread');
    const before = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 5));

    // A plain rename keeps the tag.
    const cased = (await (
      await ctx.app.request(`/api/v1/tags/${thread.id}`, json('PATCH', { name: 'Thread network' }))
    ).json()) as any;
    expect(cased).toEqual({ id: thread.id, name: 'Thread network', merged: false });

    // Renaming onto an existing name (in any case) merges.
    const merged = await ctx.app.request(`/api/v1/tags/${thred.id}`, json('PATCH', { name: 'thread NETWORK' }));
    expect(merged.status).toBe(200);
    expect(await merged.json()).toEqual({ id: thread.id, name: 'Thread network', merged: true });

    const after = (await (await ctx.app.request('/api/v1/tags')).json()) as any[];
    expect(after.map((t) => t.name)).toEqual(['Thread network']);
    const devices = (await (await ctx.app.request('/api/v1/devices')).json()) as any[];
    for (const id of [a.id, b.id, both.id]) {
      expect(devices.find((d) => d.id === id).tags.map((t: any) => t.name)).toEqual(['Thread network']);
    }
    // Every device whose tags changed comes back in a delta sync.
    const delta = (await (
      await ctx.app.request(`/api/v1/devices?updatedSince=${encodeURIComponent(before)}`)
    ).json()) as any[];
    expect(delta.map((d) => d.id).sort()).toEqual([a.id, b.id, both.id].sort());

    expect((await ctx.app.request('/api/v1/tags/nope', json('PATCH', { name: 'x' }))).status).toBe(404);
  });

  it('takes the vault.json mirror from AUTO_JSON_MIRROR only, dropping an override saved by the old switch', async () => {
    const ctx = createTestServer({ autoJsonMirror: true });
    ctx.dbHandle.sqlite
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auto_json_mirror', 'false')")
      .run();
    // A restart over the same data folder, as after an upgrade.
    const again = createTestServer({ dataDir: ctx.config.dataDir, autoJsonMirror: true });
    const settings = (await (await again.app.request('/api/v1/settings')).json()) as any;
    expect(settings.autoJsonMirror).toBe(true);
    expect(
      again.dbHandle.sqlite.prepare("SELECT value FROM settings WHERE key = 'auto_json_mirror'").get()
    ).toBeUndefined();

    // The API no longer changes it: the field is ignored.
    const patched = await again.app.request('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoJsonMirror: false }),
    });
    expect(((await patched.json()) as any).autoJsonMirror).toBe(true);
  });

  it('lists snapshots whose files were removed under the retention limit as unavailable', async () => {
    const ctx = createTestServer({ autoBackupRetention: 1 });
    const first = (await (await ctx.app.request('/api/v1/backups/now', { method: 'POST' })).json()) as any;
    // Snapshot file names carry the time to the millisecond; keep the two apart.
    await new Promise((r) => setTimeout(r, 5));
    const second = (await (await ctx.app.request('/api/v1/backups/now', { method: 'POST' })).json()) as any;
    expect(second.available).toBe(true);

    const logs = (await (await ctx.app.request('/api/v1/backups')).json()) as any[];
    const byId = new Map(logs.map((l) => [l.id, l]));
    expect(byId.get(second.id)).toMatchObject({ status: 'success', available: true });
    expect(byId.get(first.id)).toMatchObject({ status: 'success', available: false });
    const gone = await ctx.app.request(`/api/v1/backups/${first.id}/download?format=json`);
    expect(gone.status).toBe(404);
  });

  it('exposes the underlying error message only when DEBUG_ERRORS is enabled', async () => {
    const ctx = createTestServer({ debugErrors: true });
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(ctx.dbHandle.sqlite, 'prepare').mockImplementationOnce(() => {
      throw new Error('SQLITE_ERROR: no such column: foo');
    });
    const body = (await (await ctx.app.request('/api/v1/devices')).json()) as any;
    expect(body.error.message).toContain('no such column');
    logs.mockRestore();
  });

  it('only honours proxy identity headers from TRUSTED_PROXY_IPS', async () => {
    // Without an allowlist the header is meaningless: anyone who can reach the port can set it.
    const open = createTestServer({ authMode: 'proxy' });
    const spoofed = await open.app.request('/api/v1/meta', { headers: { 'Remote-User': 'attacker' } });
    expect(spoofed.status).toBe(401);
    expect(((await spoofed.json()) as any).error.message).toContain('TRUSTED_PROXY_IPS');

    // With one, only requests that actually arrived through that proxy are honoured.
    const scoped = createTestServer({ authMode: 'proxy', trustedProxyIps: ['10.9.9.9'] });
    const header = { headers: { 'Remote-User': 'someone' } };
    expect((await scoped.app.request('/api/v1/meta', header, fromPeer('192.168.1.50'))).status).toBe(401);
    expect((await scoped.app.request('/api/v1/meta', header, fromPeer('10.9.9.9'))).status).toBe(200);
    // An unknown peer fails closed rather than being treated as the proxy.
    expect((await scoped.app.request('/api/v1/meta', header)).status).toBe(401);

    expect(ipMatches('172.17.0.5', '172.16.0.0/12')).toBe(true);
    expect(ipMatches('::ffff:172.17.0.5', '172.16.0.0/12')).toBe(true);
    expect(ipMatches('192.168.1.5', '172.16.0.0/12')).toBe(false);
    // A range without its size is not /0 (which would match every address).
    expect(ipMatches('203.0.113.9', '10.0.0.1/')).toBe(false);
    expect(ipMatches('203.0.113.9', '10.0.0.1/8/0')).toBe(false);
    expect(ipMatches('203.0.113.9', '0.0.0.0/0')).toBe(true);
  });

  it('AUTH_MODE=apikey requires the key, and a browser session can be exchanged for it', async () => {
    const apiKey = 'pb_test-key-long-enough-to-be-real';
    const ctx = createTestServer({ authMode: 'apikey', apiKey });

    // Every route that was reachable anonymously under AUTH_MODE=none is now closed.
    for (const url of ['/api/v1/devices', '/api/v1/settings', '/api/v1/export?format=json']) {
      expect((await ctx.app.request(url)).status).toBe(401);
    }
    const clearAttempt = await ctx.app.request('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearApiKey: true }),
    });
    expect(clearAttempt.status).toBe(401);

    // A wrong key is refused; the right one returns a hardened cookie.
    expect(
      (
        await ctx.app.request('/api/v1/auth/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: 'not-the-key' }),
        })
      ).status
    ).toBe(401);

    const unlocked = await ctx.app.request('/api/v1/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    });
    expect(unlocked.status).toBe(200);
    const setCookieHeader = unlocked.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toMatch(/HttpOnly/i);
    expect(setCookieHeader).toMatch(/SameSite=Strict/i);

    const session = setCookieHeader.split(';')[0];
    expect((await ctx.app.request('/api/v1/devices', { headers: { Cookie: session } })).status).toBe(200);
    expect((await ctx.app.request('/api/v1/devices', { headers: { Authorization: `Bearer ${apiKey}` } })).status).toBe(
      200
    );

    // Rotating the key must sign every browser out.
    await ctx.app.request('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: session },
      body: JSON.stringify({ rotateApiKey: true }),
    });
    expect((await ctx.app.request('/api/v1/devices', { headers: { Cookie: session } })).status).toBe(401);
  });

  it('never returns the API key, or a slice of it, on a settings read', async () => {
    const apiKey = 'pb_test-key-long-enough-to-be-real';
    const ctx = createTestServer({ apiKey }); // AUTH_MODE=none: this read is unauthenticated
    const body = (await (await ctx.app.request('/api/v1/settings')).json()) as any;
    expect(body.hasApiKey).toBe(true);
    expect(JSON.stringify(body)).not.toContain(apiKey.slice(0, 6));
  });
});
