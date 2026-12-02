import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, runMigrations } from '../src/db/migrations.js';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const CHIP_MANUAL = '3497-011-2332';
const HOMEKIT = { protocol: 'homekit', qrPayload: null, manualCode: '482-91-357' };
const CHIP = { protocol: 'matter', qrPayload: CHIP_QR, manualCode: CHIP_MANUAL };

const tempDirs: string[] = [];
const contexts: ServerContext[] = [];

function server(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-sync-')), overrides = {}) {
  tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({
      dataDir: dir,
      dclLookupEnabled: false,
      autoJsonMirror: false,
      webDistDir: path.join(dir, 'no-web'),
      ...overrides,
    })
  );
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length) contexts.pop()!.close();
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

async function call(ctx: ServerContext, method: string, url: string, body?: unknown) {
  const res = await ctx.app.request(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

let n = 0;
const opId = () => `op-${++n}`;
const pull = (ctx: ServerContext, since = 0, limit?: number) =>
  call(ctx, 'GET', `/api/v1/sync/pull?since=${since}${limit ? `&limit=${limit}` : ''}`);
const push = (ctx: ServerContext, ops: unknown[], { clientId = 'phone-a', dryRun = false } = {}) =>
  call(ctx, 'POST', `/api/v1/sync/push${dryRun ? '?dryRun=true' : ''}`, { clientId, ops });

describe('migration 6 (sync)', () => {
  it('numbers an existing vault and keeps numbering every change after', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-v5-'));
    const v5 = new Database(path.join(dir, 'pairbasket.db'));
    runMigrations(v5, { migrations: MIGRATIONS.filter((m) => m.version <= 5) });
    v5.prepare("INSERT INTO areas (id, name) VALUES ('a-kitchen', 'Kitchen')").run();
    for (const [id, updated] of [
      ['d-old', '2026-01-01T00:00:00.000Z'],
      ['d-new', '2026-02-01T00:00:00.000Z'],
    ]) {
      v5.prepare(
        "INSERT INTO devices (id, name, area_id, created_at, updated_at) VALUES (?, ?, 'a-kitchen', ?, ?)"
      ).run(id, id, updated, updated);
    }
    v5.close();

    const ctx = server(dir);
    const { sqlite } = ctx.dbHandle;
    expect(sqlite.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION);
    const seq = (id: string) => (sqlite.prepare('SELECT seq FROM devices WHERE id = ?').get(id) as { seq: number }).seq;
    // Oldest change first, every row numbered, the counter past them all.
    expect(seq('d-old')).toBeGreaterThan(0);
    expect(seq('d-new')).toBeGreaterThan(seq('d-old'));
    const meta = (await call(ctx, 'GET', '/api/v1/meta')).body;
    expect(meta.syncSeq).toBeGreaterThanOrEqual(seq('d-new'));

    // A change made through the existing API (the web app) gets the next number.
    expect((await call(ctx, 'PATCH', '/api/v1/devices/d-old', { name: 'Renamed' })).status).toBe(200);
    expect(seq('d-old')).toBeGreaterThan(meta.syncSeq);
  });
});

describe('sync pull', () => {
  it('hands out what the web app changed after the cursor, and tombstones for deletions', async () => {
    const ctx = server();
    const first = await pull(ctx);
    expect(first.status).toBe(200);
    // A new vault: just its default categories.
    expect(first.body.records.every((r: any) => r.kind === 'category')).toBe(true);
    const cursor = first.body.nextSeq;

    const device = (
      await call(ctx, 'POST', '/api/v1/devices', { name: 'Lamp', codes: [{ payload: CHIP_QR }], tagNames: ['Thread'] })
    ).body;
    await call(ctx, 'DELETE', '/api/v1/categories/cat_other');
    const next = await pull(ctx, cursor);
    expect(next.body.records.map((r: any) => `${r.kind}:${r.name}`).sort()).toEqual(['device:Lamp', 'tag:Thread']);
    expect(next.body.records.find((r: any) => r.kind === 'device')).toMatchObject({
      id: device.id,
      codes: [{ protocol: 'matter', qrPayload: CHIP_QR, manualCode: CHIP_MANUAL }],
    });
    expect(next.body.tombstones).toEqual([expect.objectContaining({ kind: 'category', id: 'cat_other' })]);
    expect((await pull(ctx, next.body.nextSeq)).body).toMatchObject({ records: [], tombstones: [], hasMore: false });
  });

  it('pages with limit and refuses nonsense cursors', async () => {
    const ctx = server();
    const page = await pull(ctx, 0, 4);
    expect(page.body).toMatchObject({ hasMore: true });
    expect(page.body.records).toHaveLength(4);
    expect((await pull(ctx, page.body.nextSeq, 100)).body.records).toHaveLength(5);
    expect((await call(ctx, 'GET', '/api/v1/sync/pull?since=-1')).status).toBe(400);
    expect((await call(ctx, 'GET', '/api/v1/sync/pull?limit=5000')).status).toBe(400);
  });
});

describe('sync push', () => {
  it('saves a phone-made device under its own id, and it shows in the web app', async () => {
    const ctx = server();
    const res = await push(ctx, [
      { opId: opId(), kind: 'device', op: 'upsert', id: 'phone-device-1', fields: { name: 'Lamp', codes: [CHIP] } },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([
      { opId: expect.any(String), status: 'applied', id: 'phone-device-1', created: true },
    ]);
    expect((await call(ctx, 'GET', '/api/v1/devices/phone-device-1')).body.name).toBe('Lamp');
  });

  it('merges a sticker another client already saved, and answers a retry the same way', async () => {
    const ctx = server();
    const saved = (await call(ctx, 'POST', '/api/v1/devices', { name: 'Hall light', codes: [{ payload: CHIP_QR }] }))
      .body;
    const op = {
      opId: 'scan-1',
      kind: 'device',
      op: 'upsert',
      id: 'phone-device-2',
      fields: { codes: [CHIP, HOMEKIT] },
    };
    const first = await push(ctx, [op]);
    expect(first.body.results[0]).toMatchObject({ status: 'merged', id: saved.id });
    expect((await call(ctx, 'GET', `/api/v1/devices/${saved.id}`)).body.codes).toHaveLength(2);
    expect((await push(ctx, [op])).body).toEqual(first.body);
    expect((await call(ctx, 'GET', '/api/v1/devices')).body).toHaveLength(1);
  });

  it('previews with dryRun without saving', async () => {
    const ctx = server();
    const before = (await call(ctx, 'GET', '/api/v1/meta')).body.syncSeq;
    const res = await push(ctx, [{ opId: opId(), kind: 'device', op: 'upsert', id: 'x', fields: { codes: [CHIP] } }], {
      dryRun: true,
    });
    expect(res.body).toMatchObject({ dryRun: true, results: [{ status: 'applied' }] });
    expect((await call(ctx, 'GET', '/api/v1/devices')).body).toHaveLength(0);
    expect((await call(ctx, 'GET', '/api/v1/meta')).body.syncSeq).toBe(before);
  });

  it('deletes the photo files of a device purged by sync', async () => {
    const ctx = server();
    const device = (await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: CHIP_QR }] })).body;
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }), 'x.jpg');
    const photo = (await (
      await ctx.app.request(`/api/v1/devices/${device.id}/images/sticker`, { method: 'POST', body: fd })
    ).json()) as any;
    const file = path.join(ctx.config.uploadsDir, photo.path);
    const res = await push(ctx, [
      { opId: opId(), kind: 'device', op: 'delete', id: device.id },
      { opId: opId(), kind: 'device', op: 'purge', id: device.id },
    ]);
    expect(res.body.results.map((r: any) => r.status)).toEqual(['applied', 'applied']);
    expect(fs.existsSync(file)).toBe(false);
    expect((await pull(ctx)).body.tombstones).toEqual([expect.objectContaining({ kind: 'device', id: device.id })]);
  });

  it('rejects a malformed push as a whole', async () => {
    const ctx = server();
    expect((await call(ctx, 'POST', '/api/v1/sync/push', { ops: [] })).status).toBe(400);
    expect((await push(ctx, [{ opId: 'x', kind: 'device', op: 'explode', id: 'y' }])).status).toBe(400);
  });

  it('caps tombstones, telling clients behind them to start over', async () => {
    const ctx = server(undefined, { syncTombstoneMax: 100 });
    const cursor = (await pull(ctx)).body.nextSeq;
    for (let i = 0; i < 105; i++) {
      const tag = (await call(ctx, 'POST', '/api/v1/tags', { name: `t${i}` })).body;
      await call(ctx, 'DELETE', `/api/v1/tags/${tag.id}`);
    }
    // The cap runs after a push.
    await push(ctx, []);
    const { sqlite } = ctx.dbHandle;
    expect((sqlite.prepare('SELECT COUNT(*) AS n FROM sync_tombstones').get() as { n: number }).n).toBe(100);
    expect((await pull(ctx, cursor)).body.resetRequired).toBe(true);
  });

  it('needs the API key like every other route', async () => {
    const ctx = server(undefined, { authMode: 'apikey', apiKey: 'secret-key-1234567890' });
    expect((await pull(ctx)).status).toBe(401);
    const res = await ctx.app.request('/api/v1/sync/pull', {
      headers: { Authorization: 'Bearer secret-key-1234567890' },
    });
    expect(res.status).toBe(200);
  });
});
