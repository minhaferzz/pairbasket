import { deriveManualCodeFromQr } from '@pairbasket/shared';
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
const OTHER_MANUAL = deriveManualCodeFromQr({ discriminator: 1024, passcode: 11223344 });

const tempDirs: string[] = [];
const activeContexts: ServerContext[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-test-'));
  tempDirs.push(dir);
  return dir;
}

function createTestServer(dataDir = makeTempDir(), overrides: Parameters<typeof loadConfig>[0] = {}) {
  const config = loadConfig({
    dataDir,
    dclLookupEnabled: false,
    autoJsonMirror: true,
    webDistDir: path.join(dataDir, 'nonexistent-web-dist'),
    ...overrides,
  });
  const ctx = createPairBasketServer(config);
  activeContexts.push(ctx);
  return ctx;
}

const json = (body: unknown) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function createDevice(ctx: ServerContext, body: Record<string, unknown>) {
  const res = await ctx.app.request('/api/v1/devices', { method: 'POST', ...json(body) });
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; updatedAt: string; codes: { id: string; manualCode: string }[] };
}

afterEach(() => {
  while (activeContexts.length > 0) activeContexts.pop()!.close();
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Schema migrations', () => {
  it('builds a fresh database at the latest version without a safety snapshot', () => {
    const ctx = createTestServer();
    const { sqlite } = ctx.dbHandle;
    expect(sqlite.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION);
    const cols = (sqlite.prepare('PRAGMA table_info(devices)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('deleted_at');
    const snapshots = fs.readdirSync(ctx.config.backupsDir).filter((f) => f.startsWith('pre-migration-'));
    expect(snapshots).toHaveLength(0);
  });

  it('upgrades a pre-migration vault in place, keeping its data and writing a snapshot first', async () => {
    const dataDir = makeTempDir();
    // Recreate a database exactly as shipped before migrations: baseline schema, user_version 0.
    const legacy = new Database(path.join(dataDir, 'pairbasket.db'));
    MIGRATIONS[0]!.up(legacy);
    legacy
      .prepare(
        `INSERT INTO devices (id, name, manual_code, created_at, updated_at)
         VALUES ('legacy-1', 'Old Plug', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      .run(CHIP_MANUAL);
    expect(legacy.pragma('user_version', { simple: true })).toBe(0);
    legacy.close();

    const ctx = createTestServer(dataDir);
    expect(ctx.dbHandle.sqlite.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION);

    const devices = (await (await ctx.app.request('/api/v1/devices')).json()) as any[];
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ id: 'legacy-1', name: 'Old Plug', deletedAt: null });
    // Its code moved into pairing_codes (migration 4).
    expect(devices[0].codes).toMatchObject([{ protocol: 'matter', qrPayload: null, manualCode: CHIP_MANUAL }]);

    const snapshots = fs.readdirSync(ctx.config.backupsDir).filter((f) => f.startsWith('pre-migration-v0-'));
    expect(snapshots).toHaveLength(1);
    // The snapshot is the vault as it was: still v0, still has the device.
    const snap = new Database(path.join(ctx.config.backupsDir, snapshots[0]!), { readonly: true });
    expect(snap.pragma('user_version', { simple: true })).toBe(0);
    expect((snap.prepare('SELECT COUNT(*) AS n FROM devices').get() as { n: number }).n).toBe(1);
    snap.close();
  });

  it('is a no-op on an up-to-date database', () => {
    const ctx = createTestServer();
    const result = runMigrations(ctx.dbHandle.sqlite, { backupsDir: ctx.config.backupsDir });
    expect(result.applied).toEqual([]);
  });

  it('rolls back a failing migration and leaves user_version untouched', () => {
    const sqlite = new Database(':memory:');
    const broken = [
      ...MIGRATIONS,
      {
        version: LATEST_SCHEMA_VERSION + 1,
        name: 'broken',
        up: (db: Database.Database) => {
          db.exec('CREATE TABLE half_done (id TEXT)');
          db.exec('THIS IS NOT SQL');
        },
      },
    ];
    expect(() => runMigrations(sqlite, { migrations: broken })).toThrow();
    // Earlier migrations committed; the broken one left nothing behind.
    expect(sqlite.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION);
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'half_done'").all();
    expect(tables).toHaveLength(0);
    sqlite.close();
  });

  it('gives a vault its external-ids table, whose changes give a device a new sync seq', async () => {
    const ctx = createTestServer();
    const { sqlite } = ctx.dbHandle;
    const external = (sqlite.prepare('PRAGMA table_info(device_external_ids)').all() as { name: string }[]).map(
      (c) => c.name
    );
    expect(external).toEqual(['device_id', 'source', 'external_id']);
    const device = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    const seq = () => (sqlite.prepare('SELECT seq FROM devices WHERE id = ?').get(device.id) as { seq: number }).seq;
    const before = seq();
    sqlite.prepare("INSERT INTO device_external_ids VALUES (?, 'hubitat', '7')").run(device.id);
    expect(seq()).toBeGreaterThan(before);
    const after = seq();
    sqlite.prepare('DELETE FROM device_external_ids WHERE device_id = ?').run(device.id);
    expect(seq()).toBeGreaterThan(after);
  });

  it('leaves the Home Assistant token out of the snapshot taken before migrating', () => {
    const dir = makeTempDir();
    const sqlite = new Database(path.join(dir, 'pairbasket.db'));
    runMigrations(sqlite);
    sqlite
      .prepare(
        "INSERT INTO settings (key, value) VALUES ('ha_url', 'http://ha.local:8123'), ('ha_token', 'secret-token')"
      )
      .run();
    const next = { version: LATEST_SCHEMA_VERSION + 1, name: 'next', up: () => {} };
    const { snapshotPath } = runMigrations(sqlite, {
      backupsDir: path.join(dir, 'backups'),
      migrations: [...MIGRATIONS, next],
    });

    const snap = new Database(snapshotPath!, { readonly: true });
    const keys = (snap.prepare('SELECT key FROM settings').all() as { key: string }[]).map((r) => r.key);
    snap.close();
    expect(keys).toContain('ha_url');
    expect(keys).not.toContain('ha_token');
    expect(fs.readFileSync(snapshotPath!).includes('secret-token')).toBe(false);
    // The vault itself keeps it.
    expect(sqlite.prepare("SELECT value FROM settings WHERE key = 'ha_token'").get()).toEqual({
      value: 'secret-token',
    });
    sqlite.close();
  });

  it('refuses to open a database written by a newer build', () => {
    const sqlite = new Database(':memory:');
    sqlite.pragma(`user_version = ${LATEST_SCHEMA_VERSION + 5}`);
    expect(() => runMigrations(sqlite)).toThrow(/newer than this PairBasket build supports/);
    sqlite.close();
  });
});

describe('Trash / soft delete', () => {
  it('moves a deleted device to Trash, hides it everywhere, and restores it intact', async () => {
    const ctx = createTestServer();
    const d = await createDevice(ctx, { name: 'Desk Lamp', codes: [{ payload: CHIP_MANUAL }], tagNames: ['Thread'] });

    const del = await ctx.app.request(`/api/v1/devices/${d.id}`, { method: 'DELETE' });
    expect(del.status).toBe(200);

    // Hidden from normal reads, export, and the vault.json mirror.
    expect((await ctx.app.request(`/api/v1/devices/${d.id}`)).status).toBe(404);
    expect((await (await ctx.app.request('/api/v1/devices')).json()) as any[]).toHaveLength(0);
    const exported = (await (await ctx.app.request('/api/v1/export?format=json')).json()) as any;
    expect(exported.devices).toHaveLength(0);
    await ctx.mirror.flushNow();
    expect(JSON.parse(fs.readFileSync(ctx.config.mirrorPath, 'utf8')).devices).toHaveLength(0);

    // Writes treat it as gone.
    expect((await ctx.app.request(`/api/v1/devices/${d.id}`, { method: 'PATCH', ...json({ name: 'x' }) })).status).toBe(
      404
    );
    expect((await ctx.app.request(`/api/v1/devices/${d.id}`, { method: 'DELETE' })).status).toBe(404);

    const meta = (await (await ctx.app.request('/api/v1/meta')).json()) as any;
    expect(meta).toMatchObject({ deviceCount: 0, trashCount: 1, trashRetentionDays: 30 });

    const trashList = (await (await ctx.app.request('/api/v1/trash')).json()) as any[];
    expect(trashList).toHaveLength(1);
    expect(trashList[0].id).toBe(d.id);
    expect(Date.parse(trashList[0].purgeAt) - Date.parse(trashList[0].deletedAt)).toBe(30 * 86_400_000);

    const restore = await ctx.app.request(`/api/v1/trash/${d.id}/restore`, { method: 'POST' });
    expect(restore.status).toBe(200);
    const restored = (await restore.json()) as any;
    expect(restored).toMatchObject({ name: 'Desk Lamp', deletedAt: null });
    expect(restored.tags.map((t: any) => t.name)).toEqual(['Thread']);
    expect((await (await ctx.app.request('/api/v1/trash')).json()) as any[]).toHaveLength(0);
  });

  it('lets a trashed code be re-added, then refuses to restore the old copy as a duplicate', async () => {
    const ctx = createTestServer();
    const original = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    await ctx.app.request(`/api/v1/devices/${original.id}`, { method: 'DELETE' });

    const parse = (await (
      await ctx.app.request('/api/v1/parse', { method: 'POST', ...json({ payload: CHIP_MANUAL }) })
    ).json()) as any;
    expect(parse.duplicateDeviceId).toBeNull();

    const readded = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    const restore = await ctx.app.request(`/api/v1/trash/${original.id}/restore`, { method: 'POST' });
    expect(restore.status).toBe(409);
    expect(((await restore.json()) as any).error).toMatchObject({
      code: 'DUPLICATE_PAYLOAD',
      details: { existingDeviceId: readded.id },
    });
  });

  it('bulk delete goes to Trash and bulk restore brings it back (undo)', async () => {
    const ctx = createTestServer();
    const a = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    const b = await createDevice(ctx, { codes: [{ payload: OTHER_MANUAL }] });

    const del = await ctx.app.request('/api/v1/devices/bulk-delete', {
      method: 'POST',
      ...json({ ids: [a.id, b.id] }),
    });
    expect(await del.json()).toEqual({ deleted: 2 });

    // Bulk edit must not touch trashed rows.
    const edit = await ctx.app.request('/api/v1/devices/bulk', {
      method: 'POST',
      ...json({ ids: [a.id, b.id], status: 'storage' }),
    });
    expect(await edit.json()).toEqual({ updated: 0 });

    const undo = await ctx.app.request('/api/v1/trash/restore', { method: 'POST', ...json({ ids: [a.id, b.id] }) });
    const undone = (await undo.json()) as any;
    expect(undone.restored.sort()).toEqual([a.id, b.id].sort());
    expect(undone.conflicts).toEqual([]);
    expect((await (await ctx.app.request('/api/v1/devices')).json()) as any[]).toHaveLength(2);
  });

  it('reports deletions to delta-sync clients as tombstones', async () => {
    const ctx = createTestServer();
    const d = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    const since = d.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    await ctx.app.request(`/api/v1/devices/${d.id}`, { method: 'DELETE' });

    const delta = (await (
      await ctx.app.request(`/api/v1/devices?updatedSince=${encodeURIComponent(since)}`)
    ).json()) as any[];
    expect(delta).toHaveLength(1);
    expect(delta[0].id).toBe(d.id);
    expect(delta[0].deletedAt).toEqual(expect.any(String));

    const meta = (await (await ctx.app.request('/api/v1/meta')).json()) as any;
    expect(meta.lastModified > since).toBe(true);
  });

  it('keeps photos while trashed and removes them only on purge', async () => {
    const ctx = createTestServer();
    const d = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }), 'x.jpg');
    const up = (await (
      await ctx.app.request(`/api/v1/devices/${d.id}/images/sticker`, { method: 'POST', body: fd })
    ).json()) as any;
    const photo = path.join(ctx.config.uploadsDir, up.path);

    await ctx.app.request(`/api/v1/devices/${d.id}`, { method: 'DELETE' });
    expect(fs.existsSync(photo)).toBe(true);
    // Trash view can still show the sticker photo.
    expect((await ctx.app.request(`/api/v1/devices/${d.id}/images/sticker`)).status).toBe(200);

    const purge = await ctx.app.request(`/api/v1/trash/${d.id}`, { method: 'DELETE' });
    expect(purge.status).toBe(200);
    expect(fs.existsSync(photo)).toBe(false);
    expect(ctx.dbHandle.sqlite.prepare('SELECT 1 FROM devices WHERE id = ?').get(d.id)).toBeUndefined();
  });

  it('purges only devices older than the retention window, and never live ones', async () => {
    const ctx = createTestServer(undefined, { trashRetentionDays: 7 });
    const old = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    const recent = await createDevice(ctx, { codes: [{ payload: OTHER_MANUAL }] });
    await ctx.app.request('/api/v1/devices/bulk-delete', { method: 'POST', ...json({ ids: [old.id, recent.id] }) });
    const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000).toISOString();
    ctx.dbHandle.sqlite.prepare('UPDATE devices SET deleted_at = ? WHERE id = ?').run(eightDaysAgo, old.id);

    expect(await ctx.trash.purgeExpired()).toBe(1);
    const remaining = (await (await ctx.app.request('/api/v1/trash')).json()) as any[];
    expect(remaining.map((r) => r.id)).toEqual([recent.id]);

    // Empty Trash removes the rest; a purge can never reach a live device.
    const live = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    expect((await ctx.app.request(`/api/v1/trash/${live.id}`, { method: 'DELETE' })).status).toBe(404);
    expect(await (await ctx.app.request('/api/v1/trash', { method: 'DELETE' })).json()).toEqual({ purged: 1 });
    expect((await (await ctx.app.request('/api/v1/devices')).json()) as any[]).toHaveLength(1);
  });

  it('importing a file that contains a trashed device restores it, even with strategy=skip', async () => {
    const ctx = createTestServer();
    await createDevice(ctx, { name: 'Porch Light', codes: [{ payload: CHIP_MANUAL }] });
    const bundle = await (await ctx.app.request('/api/v1/export?format=json')).json();
    const [device] = (await (await ctx.app.request('/api/v1/devices')).json()) as any[];
    await ctx.app.request(`/api/v1/devices/${device.id}`, { method: 'DELETE' });

    const res = await ctx.app.request('/api/v1/import?dryRun=false&strategy=skip', { method: 'POST', ...json(bundle) });
    expect(await res.json()).toMatchObject({ restored: 1, added: 0, skipped: 0, updated: 0 });
    const after = (await (await ctx.app.request('/api/v1/devices')).json()) as any[];
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: device.id, name: 'Porch Light', deletedAt: null });
  });

  it('documents the Trash routes in the OpenAPI spec', async () => {
    const ctx = createTestServer();
    const spec = (await (await ctx.app.request('/api/v1/openapi.json')).json()) as any;
    for (const p of ['/api/v1/trash', '/api/v1/trash/{id}', '/api/v1/trash/{id}/restore', '/api/v1/trash/restore']) {
      expect(spec.paths[p]).toBeDefined();
    }
  });
});

describe('Unique live pairing codes', () => {
  const insert = (db: Database.Database, row: Record<string, unknown>) =>
    db
      .prepare(
        `INSERT INTO devices (id, name, qr_payload, manual_code, is_favorite, created_at, updated_at, deleted_at)
         VALUES (@id, @name, @qr, @manual, @fav, @created, @updated, @deleted)`
      )
      .run({ name: null, qr: null, manual: null, fav: 0, created: '2026-01-01T00:00:00.000Z', deleted: null, ...row });

  it('migrating a vault with duplicates keeps the newest copy and moves the rest to Trash', async () => {
    const dataDir = makeTempDir();
    const v2 = new Database(path.join(dataDir, 'pairbasket.db'));
    runMigrations(v2, { migrations: MIGRATIONS.filter((m) => m.version <= 2) });
    expect(v2.pragma('user_version', { simple: true })).toBe(2);
    // Same QR twice: the later edit wins.
    insert(v2, { id: 'qr-old', name: 'Old', qr: CHIP_QR, manual: CHIP_MANUAL, updated: '2026-02-01T00:00:00.000Z' });
    insert(v2, { id: 'qr-new', name: 'New', qr: CHIP_QR, manual: CHIP_MANUAL, updated: '2026-03-01T00:00:00.000Z' });
    // A manual-only entry duplicating another device's code: the favorite wins even though older.
    insert(v2, { id: 'man-fav', name: 'Fav', manual: OTHER_MANUAL, fav: 1, updated: '2026-01-05T00:00:00.000Z' });
    insert(v2, { id: 'man-plain', name: 'Plain', manual: OTHER_MANUAL, updated: '2026-04-01T00:00:00.000Z' });
    // Already in Trash and sharing a live code: left exactly as it was.
    insert(v2, {
      id: 'trashed',
      manual: OTHER_MANUAL,
      updated: '2026-01-02T00:00:00.000Z',
      deleted: '2026-01-03T00:00:00.000Z',
    });
    v2.close();

    const ctx = createTestServer(dataDir);
    const { sqlite } = ctx.dbHandle;
    expect(sqlite.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION);

    const live = ((await (await ctx.app.request('/api/v1/devices')).json()) as any[]).map((d) => d.id).sort();
    expect(live).toEqual(['man-fav', 'qr-new']);
    const trashed = ((await (await ctx.app.request('/api/v1/trash')).json()) as any[]).map((d) => d.id).sort();
    expect(trashed).toEqual(['man-plain', 'qr-old', 'trashed']);
    const untouched = sqlite.prepare("SELECT deleted_at AS d FROM devices WHERE id = 'trashed'").get() as { d: string };
    expect(untouched.d).toBe('2026-01-03T00:00:00.000Z');

    const snapshots = fs
      .readdirSync(ctx.config.backupsDir)
      .filter((f) => f.startsWith(`pre-migration-v2-to-v${LATEST_SCHEMA_VERSION}-`));
    expect(snapshots).toHaveLength(1);

    // Every device kept its code through migration 4, trashed ones included.
    const codes = sqlite
      .prepare(
        'SELECT device_id AS d, qr_payload AS qr, manual_code AS m, device_deleted_at AS del FROM pairing_codes ORDER BY device_id'
      )
      .all() as { d: string; qr: string | null; m: string; del: string | null }[];
    expect(codes.map((c) => c.d)).toEqual(['man-fav', 'man-plain', 'qr-new', 'qr-old', 'trashed']);
    expect(codes.find((c) => c.d === 'qr-new')).toMatchObject({ qr: CHIP_QR, m: CHIP_MANUAL, del: null });
    expect(codes.find((c) => c.d === 'trashed')!.del).toBe('2026-01-03T00:00:00.000Z');
  });

  it('the database itself refuses a second live device with the same code, but not one in Trash', () => {
    const ctx = createTestServer();
    const { sqlite } = ctx.dbHandle;
    const now = new Date().toISOString();
    let n = 0;
    const addDevice = (deleted: string | null = null) => {
      const id = `dev-${++n}`;
      sqlite
        .prepare('INSERT INTO devices (id, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?)')
        .run(id, now, now, deleted);
      return id;
    };
    const addCode = (deviceId: string, protocol: string, manual: string, qr: string | null = null) =>
      sqlite
        .prepare(
          `INSERT INTO pairing_codes (id, device_id, protocol, qr_payload, manual_code, created_at, device_deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, (SELECT deleted_at FROM devices WHERE id = ?))`
        )
        .run(`code-${++n}`, deviceId, protocol, qr, manual, now, deviceId);

    addCode(addDevice(), 'matter', CHIP_MANUAL);
    expect(() => addCode(addDevice(), 'matter', CHIP_MANUAL)).toThrow(
      /UNIQUE constraint failed: pairing_codes\.protocol, pairing_codes\.manual_code/
    );
    addCode(addDevice(), 'matter', OTHER_MANUAL, CHIP_QR);
    expect(() => addCode(addDevice(), 'matter', '1111-111-1111', CHIP_QR)).toThrow(
      /UNIQUE constraint failed: pairing_codes\.protocol, pairing_codes\.qr_payload/
    );
    // Trashed devices are outside the index: any number may share a live code.
    expect(() => addCode(addDevice(now), 'matter', CHIP_MANUAL)).not.toThrow();
    expect(() => addCode(addDevice(now), 'matter', CHIP_MANUAL)).not.toThrow();
    // The same digits under another protocol are a different code.
    expect(() => addCode(addDevice(), 'zwave', CHIP_MANUAL)).not.toThrow();
    // HomeKit setup codes may repeat (shared default codes); HomeKit QR payloads may not.
    addCode(addDevice(), 'homekit', '031-45-154', 'X-HM://0023ISYWYTEST');
    expect(() => addCode(addDevice(), 'homekit', '031-45-154')).not.toThrow();
    expect(() => addCode(addDevice(), 'homekit', '031-45-154', 'X-HM://0023ISYWYTEST')).toThrow(/UNIQUE/);
  });

  it("keeps each code's copy of deleted_at in step with its device", async () => {
    const ctx = createTestServer();
    const d = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }, { payload: '48291357' }] });
    const state = () =>
      (
        ctx.dbHandle.sqlite
          .prepare('SELECT device_deleted_at AS del FROM pairing_codes WHERE device_id = ?')
          .all(d.id) as {
          del: string | null;
        }[]
      ).map((r) => r.del === null);
    expect(state()).toEqual([true, true]);
    await ctx.app.request(`/api/v1/devices/${d.id}`, { method: 'DELETE' });
    expect(state()).toEqual([false, false]);
    await ctx.app.request(`/api/v1/trash/${d.id}/restore`, { method: 'POST' });
    expect(state()).toEqual([true, true]);
  });

  it("editing a device onto another device's code returns 409, not a 500", async () => {
    const ctx = createTestServer();
    const a = await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    const b = await createDevice(ctx, { codes: [{ payload: OTHER_MANUAL }] });

    const res = await ctx.app.request(`/api/v1/devices/${b.id}`, {
      method: 'PATCH',
      ...json({ codes: [{ payload: CHIP_MANUAL }] }),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error).toMatchObject({
      code: 'DUPLICATE_PAYLOAD',
      details: { existingDeviceId: a.id },
    });
    // Re-saving a device's own code is not a conflict.
    const self = await ctx.app.request(`/api/v1/devices/${a.id}`, {
      method: 'PATCH',
      ...json({ codes: [{ id: a.codes[0]!.id }], name: 'Same' }),
    });
    expect(self.status).toBe(200);
    // Nor is replacing it with the same code typed again.
    const retyped = await ctx.app.request(`/api/v1/devices/${a.id}`, {
      method: 'PATCH',
      ...json({ codes: [{ payload: CHIP_MANUAL }] }),
    });
    expect(retyped.status).toBe(200);
  });

  it('import skips a row whose code belongs to a different live device instead of failing the whole import', async () => {
    const ctx = createTestServer();
    const a = await createDevice(ctx, { name: 'A', codes: [{ payload: CHIP_MANUAL }] });
    const b = await createDevice(ctx, { name: 'B', codes: [{ payload: OTHER_MANUAL }] });
    const bundle = (await (await ctx.app.request('/api/v1/export?format=json')).json()) as any;
    // The file's copy of A now carries B's code; the file also brings one new device.
    const matter = (manualCode: string) => [{ protocol: 'matter', qrPayload: null, manualCode }];
    bundle.devices.find((d: any) => d.id === a.id).codes = matter(OTHER_MANUAL);
    const third = deriveManualCodeFromQr({ discriminator: 2048, passcode: 55667788 });
    bundle.devices.push({ ...bundle.devices[0], id: 'brand-new', name: 'C', codes: matter(third) });

    const res = await ctx.app.request('/api/v1/import?dryRun=false&strategy=overwrite', {
      method: 'POST',
      ...json(bundle),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ added: 1, updated: 1, skipped: 1 });
    const after = (await (await ctx.app.request('/api/v1/devices')).json()) as any[];
    expect(after.find((d) => d.id === a.id).codes[0].manualCode).toBe(CHIP_MANUAL);
    expect(after.find((d) => d.id === b.id).codes[0].manualCode).toBe(OTHER_MANUAL);
    expect(after).toHaveLength(3);
  });
});

describe('Snapshot download', () => {
  it('streams the snapshot with a Content-Length matching the file', async () => {
    const ctx = createTestServer();
    await createDevice(ctx, { codes: [{ payload: CHIP_MANUAL }] });
    const snap = (await (await ctx.app.request('/api/v1/backups/now', { method: 'POST' })).json()) as any;

    const res = await ctx.app.request(`/api/v1/backups/${snap.id}/download?format=db`);
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const onDisk = fs.readFileSync(path.join(ctx.config.backupsDir, snap.filePath));
    expect(res.headers.get('content-length')).toBe(String(onDisk.length));
    expect(Buffer.from(bytes).equals(onDisk)).toBe(true);
    // A valid SQLite file, not a truncated stream.
    expect(Buffer.from(bytes.subarray(0, 15)).toString()).toBe('SQLite format 3');
  });
});
