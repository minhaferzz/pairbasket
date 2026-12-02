import { decodeBase38, deriveManualCodeFromQr, encodeBase38, encodeHomeKitQr, encodeZWaveQr } from '@pairbasket/shared';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MIGRATIONS, runMigrations } from '../src/db/migrations.js';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const CHIP_MANUAL = '3497-011-2332';
const HK_QR = encodeHomeKitQr({ setupCode: '482-91-357', setupId: 'AB12', category: 7 });
const DSK = '18234-50219-33781-04456-29903-61127-08845-52390';
const ZW_QR = encodeZWaveQr({ dsk: DSK, manufacturerId: 0x0371, productType: 2, productId: 7 });
const OTHER_MANUAL = deriveManualCodeFromQr({ discriminator: 1024, passcode: 11223344 });
// The same commissioning data as CHIP_QR plus a serial number: a different QR payload.
const CHIP_QR_WITH_SERIAL = (() => {
  const base = decodeBase38(CHIP_QR.slice(3));
  const serial = new TextEncoder().encode('SN1');
  const tlv = new Uint8Array([0x15, 0x2c, 0x00, serial.length, ...serial, 0x18]);
  return `MT:${encodeBase38(new Uint8Array([...base, ...tlv]))}`;
})();

const tempDirs: string[] = [];
const contexts: ServerContext[] = [];

function server(dataDir?: string): ServerContext {
  const dir = dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-codes-'));
  if (!dataDir) tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({ dataDir: dir, dclLookupEnabled: false, autoJsonMirror: false, webDistDir: path.join(dir, 'none') })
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
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

describe('Pairing codes for Matter, HomeKit and Z-Wave', () => {
  it('parses each protocol and reports duplicates', async () => {
    const ctx = server();
    const hk = await call(ctx, 'POST', '/api/v1/parse', { payload: HK_QR });
    expect(hk.status).toBe(200);
    expect(hk.body).toMatchObject({
      inputType: 'qr',
      code: { protocol: 'homekit', manualCode: '482-91-357', decoded: { setupId: 'AB12', categoryName: 'Outlet' } },
      allPayloads: [],
      dcl: null,
      duplicateDeviceId: null,
      duplicateBlocking: false,
    });

    const zw = await call(ctx, 'POST', '/api/v1/parse', { payload: ZW_QR });
    expect(zw.body.code).toMatchObject({
      protocol: 'zwave',
      manualCode: DSK,
      decoded: { pin: '18234', manufacturerId: 0x0371 },
    });

    const typed = await call(ctx, 'POST', '/api/v1/parse', { payload: '48291357' });
    expect(typed.body.code).toMatchObject({ protocol: 'homekit', qrPayload: null, manualCode: '482-91-357' });

    const pin = await call(ctx, 'POST', '/api/v1/parse', { payload: '18234', protocol: 'zwave' });
    expect(pin.status).toBe(422);
    expect(pin.body.error).toMatchObject({ code: 'INVALID_PAIRING_CODE', details: { protocol: 'zwave' } });
    expect(pin.body.error.message).toMatch(/full 40-digit DSK/);
  });

  it('creates a device with several codes, primary first, and finds it by any of them', async () => {
    const ctx = server();
    const created = await call(ctx, 'POST', '/api/v1/devices', {
      name: 'Eve Energy',
      codes: [{ payload: CHIP_QR }, { payload: HK_QR }],
    });
    expect(created.status).toBe(201);
    expect(created.body.codes.map((c: any) => c.protocol)).toEqual(['matter', 'homekit']);
    expect(created.body.vendorId).toBe(65521); // from the Matter code

    for (const q of ['482-91-357', '48291357', '3497-011']) {
      const found = await call(ctx, 'GET', `/api/v1/devices?q=${encodeURIComponent(q)}`);
      expect(found.body.map((d: any) => d.id)).toEqual([created.body.id]);
    }
    const byProtocol = await call(ctx, 'GET', '/api/v1/devices?protocol=homekit');
    expect(byProtocol.body).toHaveLength(1);
    expect((await call(ctx, 'GET', '/api/v1/devices?protocol=zwave')).body).toHaveLength(0);

    // Each code is a duplicate on its own.
    const parse = await call(ctx, 'POST', '/api/v1/parse', { payload: HK_QR });
    expect(parse.body).toMatchObject({ duplicateDeviceId: created.body.id, duplicateBlocking: true });
    expect((await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: HK_QR }] })).status).toBe(409);
  });

  it('allows a typed HomeKit setup code to repeat, with a warning, but not a HomeKit QR code', async () => {
    const ctx = server();
    const first = await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: '031-45-154' }] });
    expect(first.status).toBe(201);
    const parse = await call(ctx, 'POST', '/api/v1/parse', { payload: '03145154' });
    expect(parse.body).toMatchObject({ duplicateDeviceId: first.body.id, duplicateBlocking: false });
    expect((await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: '03145154' }] })).status).toBe(201);
  });

  it('rejects the same code twice in one request', async () => {
    const ctx = server();
    const res = await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: CHIP_QR }, { payload: CHIP_QR }] });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/listed twice/);
  });

  it('adds and removes single codes, keeping at least one', async () => {
    const ctx = server();
    const d = (await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: CHIP_MANUAL }] })).body;

    const added = await call(ctx, 'POST', `/api/v1/devices/${d.id}/codes`, { payload: ZW_QR });
    expect(added.status).toBe(201);
    expect(added.body.codes.map((c: any) => c.protocol)).toEqual(['matter', 'zwave']);
    expect(added.body.updatedAt > d.updatedAt).toBe(true);

    // The same code again, on this device or another, is refused.
    expect((await call(ctx, 'POST', `/api/v1/devices/${d.id}/codes`, { payload: DSK })).status).toBe(409);

    const matterCode = added.body.codes[0].id;
    const removed = await call(ctx, 'DELETE', `/api/v1/devices/${d.id}/codes/${matterCode}`);
    expect(removed.status).toBe(200);
    expect(removed.body.codes.map((c: any) => c.protocol)).toEqual(['zwave']);
    expect(removed.body.vendorId).toBeNull();

    const last = await call(ctx, 'DELETE', `/api/v1/devices/${d.id}/codes/${removed.body.codes[0].id}`);
    expect(last.status).toBe(422);
    expect(last.body.error.code).toBe('LAST_CODE');
    expect((await call(ctx, 'DELETE', `/api/v1/devices/${d.id}/codes/nope`)).status).toBe(404);
  });

  it('replaces the code set on PATCH: keeps by id, adds by payload, removes the rest, in order', async () => {
    const ctx = server();
    const d = (await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: CHIP_QR }, { payload: HK_QR }] })).body;
    const [matter, homekit] = d.codes;

    const patched = await call(ctx, 'PATCH', `/api/v1/devices/${d.id}`, {
      name: 'Plug',
      codes: [{ id: homekit.id }, { payload: DSK }],
    });
    expect(patched.status).toBe(200);
    expect(patched.body.codes.map((c: any) => c.protocol)).toEqual(['homekit', 'zwave']);
    expect(patched.body.codes[0].id).toBe(homekit.id);
    expect(patched.body.vendorId).toBeNull();
    expect(patched.body.name).toBe('Plug');

    // The removed Matter code is free for another device now.
    expect((await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: CHIP_QR }] })).status).toBe(201);
    expect(matter.id).not.toBe(homekit.id);

    // A code id from another device is not this device's to keep.
    const other = (await call(ctx, 'GET', '/api/v1/devices?protocol=matter')).body[0];
    const foreign = await call(ctx, 'PATCH', `/api/v1/devices/${d.id}`, { codes: [{ id: other.codes[0].id }] });
    expect(foreign.status).toBe(404);
    // An empty set is refused by validation: a device keeps at least one code.
    expect((await call(ctx, 'PATCH', `/api/v1/devices/${d.id}`, { codes: [] })).status).toBe(400);
  });

  it('refuses to restore a device when any of its codes is taken', async () => {
    const ctx = server();
    const d = (await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: CHIP_MANUAL }, { payload: DSK }] }))
      .body;
    await call(ctx, 'DELETE', `/api/v1/devices/${d.id}`);
    // A new device takes the second code while the first sits in Trash.
    const taker = (await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: ZW_QR }] })).body;
    const restore = await call(ctx, 'POST', `/api/v1/trash/${d.id}/restore`);
    expect(restore.status).toBe(409);
    expect(restore.body.error.details.existingDeviceId).toBe(taker.id);
  });

  it('exports every code and imports both export versions', async () => {
    const ctx = server();
    await call(ctx, 'POST', '/api/v1/devices', { name: 'Eve', codes: [{ payload: CHIP_QR }, { payload: HK_QR }] });
    const exported = (await call(ctx, 'GET', '/api/v1/export?format=json')).body;
    expect(exported.schemaVersion).toBe(2);
    expect(exported.devices[0].codes).toEqual([
      { protocol: 'matter', qrPayload: CHIP_QR, manualCode: CHIP_MANUAL },
      { protocol: 'homekit', qrPayload: HK_QR, manualCode: '482-91-357' },
    ]);

    const fresh = server();
    const v2 = await call(fresh, 'POST', '/api/v1/import?dryRun=false', exported);
    expect(v2.body).toMatchObject({ added: 1, invalid: 0 });
    const [copy] = (await call(fresh, 'GET', '/api/v1/devices')).body;
    expect(copy.codes.map((c: any) => c.manualCode)).toEqual([CHIP_MANUAL, '482-91-357']);

    // A file from before multi-protocol codes: one Matter code per device.
    const { areas, ...rest } = exported;
    const { areaId, ...device } = exported.devices[0];
    const v1 = {
      ...rest,
      schemaVersion: 1,
      rooms: areas, // version 1 exports call areas rooms
      devices: [
        {
          ...device,
          id: 'v1-device',
          codes: undefined,
          roomId: areaId,
          protocol: 'matter',
          qrPayload: null,
          manualCode: OTHER_MANUAL,
        },
      ],
    };
    const older = server();
    const res = await call(older, 'POST', '/api/v1/import?dryRun=false', v1);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ added: 1, invalid: 0 });
    const [imported] = (await call(older, 'GET', '/api/v1/devices')).body;
    expect(imported.codes).toMatchObject([{ protocol: 'matter', qrPayload: null, manualCode: OTHER_MANUAL }]);
  });

  it('migrates a version 3 vault: codes move out of devices, nothing else changes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-v3-'));
    tempDirs.push(dir);
    const v3 = new Database(path.join(dir, 'pairbasket.db'));
    runMigrations(v3, { migrations: MIGRATIONS.filter((m) => m.version <= 3) });
    v3.prepare(
      `INSERT INTO devices (id, name, qr_payload, manual_code, vendor_id, product_id, created_at, updated_at)
       VALUES ('qr', 'QR plug', ?, ?, 65521, 32768, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')`
    ).run(CHIP_QR, CHIP_MANUAL);
    // QR only, no stored manual code: the migration derives it.
    v3.prepare(
      `INSERT INTO devices (id, name, qr_payload, created_at, updated_at, deleted_at)
       VALUES ('qr-only', 'In trash', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-03T00:00:00.000Z')`
    ).run(CHIP_QR_WITH_SERIAL);
    v3.close();

    const ctx = server(dir);
    const cols = (ctx.dbHandle.sqlite.prepare('PRAGMA table_info(devices)').all() as { name: string }[]).map(
      (c) => c.name
    );
    expect(cols).not.toContain('qr_payload');
    expect(cols).not.toContain('protocol');

    const [live] = (await call(ctx, 'GET', '/api/v1/devices')).body;
    expect(live).toMatchObject({ id: 'qr', name: 'QR plug', vendorId: 65521, updatedAt: '2026-01-02T00:00:00.000Z' });
    expect(live.codes).toMatchObject([{ protocol: 'matter', qrPayload: CHIP_QR, manualCode: CHIP_MANUAL }]);
    const [trashed] = (await call(ctx, 'GET', '/api/v1/trash')).body;
    expect(trashed.codes[0]).toMatchObject({ qrPayload: CHIP_QR_WITH_SERIAL, manualCode: CHIP_MANUAL });
  });

  it('migration 5 renames rooms to areas in place, keeping every assignment', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-v4-'));
    tempDirs.push(dir);
    const v4 = new Database(path.join(dir, 'pairbasket.db'));
    runMigrations(v4, { migrations: MIGRATIONS.filter((m) => m.version <= 4) });
    v4.prepare("INSERT INTO rooms (id, name, floor, sort_order) VALUES ('r-kitchen', 'Kitchen', 'Ground', 2)").run();
    v4.prepare(
      `INSERT INTO devices (id, name, room_id, created_at, updated_at)
       VALUES ('d1', 'Kettle Plug', 'r-kitchen', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')`
    ).run();
    v4.prepare(
      `INSERT INTO pairing_codes (id, device_id, protocol, manual_code, created_at) VALUES ('c1', 'd1', 'matter', ?, '2026-01-01T00:00:00.000Z')`
    ).run(CHIP_MANUAL);
    v4.close();

    const ctx = server(dir);
    const { sqlite } = ctx.dbHandle;
    const tables = (
      sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((t) => t.name);
    expect(tables).toContain('areas');
    expect(tables).not.toContain('rooms');

    expect((await call(ctx, 'GET', '/api/v1/areas')).body).toEqual([
      { id: 'r-kitchen', name: 'Kitchen', floor: 'Ground', icon: null, sortOrder: 2 },
    ]);
    const [device] = (await call(ctx, 'GET', '/api/v1/devices')).body;
    expect(device).toMatchObject({
      id: 'd1',
      name: 'Kettle Plug',
      areaId: 'r-kitchen',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
    expect(device.codes[0].manualCode).toBe(CHIP_MANUAL);

    // The foreign key followed the rename: deleting the area unassigns the device.
    expect((await call(ctx, 'DELETE', '/api/v1/areas/r-kitchen')).status).toBe(200);
    expect((await call(ctx, 'GET', '/api/v1/devices')).body[0].areaId).toBeNull();
    expect(fs.readdirSync(path.join(dir, 'backups')).some((f) => /^pre-migration-v4-to-v\d+-/.test(f))).toBe(true);
  });

  it('documents the code routes in the OpenAPI spec', async () => {
    const spec = (await call(server(), 'GET', '/api/v1/openapi.json')).body;
    expect(spec.paths['/api/v1/devices/{id}/codes'].post).toBeDefined();
    expect(spec.paths['/api/v1/devices/{id}/codes/{codeId}'].delete).toBeDefined();
  });
});

describe('Merging devices', () => {
  async function upload(ctx: ServerContext, id: string) {
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }), 'x.jpg');
    return ctx.app.request(`/api/v1/devices/${id}/images/sticker`, { method: 'POST', body: fd });
  }

  it('folds a second device into the first: codes, empty fields, notes, tags, favorite and photo', async () => {
    const ctx = server();
    const area = (await call(ctx, 'POST', '/api/v1/areas', { name: 'Office' })).body;
    const keep = (
      await call(ctx, 'POST', '/api/v1/devices', {
        name: 'Eve Energy',
        codes: [{ payload: CHIP_QR }],
        notes: 'Hold 10 s to reset.',
        tagNames: ['Thread'],
      })
    ).body;
    const other = (
      await call(ctx, 'POST', '/api/v1/devices', {
        name: 'Unnamed scan',
        areaId: area.id,
        codes: [{ payload: HK_QR }],
        notes: 'HomeKit sticker under the base.',
        tagNames: ['Apple Home'],
        isFavorite: true,
      })
    ).body;
    expect((await upload(ctx, other.id)).status).toBe(200);

    const merged = await call(ctx, 'POST', '/api/v1/devices/merge', { targetId: keep.id, sourceIds: [other.id] });
    expect(merged.status).toBe(200);
    expect(merged.body).toMatchObject({
      id: keep.id,
      name: 'Eve Energy', // the kept device's own value wins
      areaId: area.id, // an empty field is filled in
      isFavorite: true,
      notes: 'Hold 10 s to reset.\n\nHomeKit sticker under the base.',
      vendorId: 65521,
    });
    expect(merged.body.codes.map((c: any) => c.protocol)).toEqual(['matter', 'homekit']);
    expect(merged.body.tags.map((t: any) => t.name).sort()).toEqual(['Apple Home', 'Thread']);
    // A copy under a new, random name (never built from an id).
    expect(merged.body.stickerImagePath).toMatch(/^sticker-[0-9a-f-]{36}\.jpg$/);
    expect((await ctx.app.request(`/api/v1/devices/${keep.id}/images/sticker`)).status).toBe(200);

    // The other device is in Trash as a backup, and can't come back while its code is taken.
    expect((await call(ctx, 'GET', '/api/v1/devices')).body.map((d: any) => d.id)).toEqual([keep.id]);
    expect((await call(ctx, 'GET', '/api/v1/trash')).body.map((d: any) => d.id)).toEqual([other.id]);
    expect((await call(ctx, 'POST', `/api/v1/trash/${other.id}/restore`)).status).toBe(409);
  });

  it('refuses nothing to merge, a missing device, and more codes than a device holds', async () => {
    const ctx = server();
    const a = (await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: CHIP_MANUAL }] })).body;
    expect(
      (await call(ctx, 'POST', '/api/v1/devices/merge', { targetId: a.id, sourceIds: [a.id] })).body.error.code
    ).toBe('NOTHING_TO_MERGE');
    expect((await call(ctx, 'POST', '/api/v1/devices/merge', { targetId: a.id, sourceIds: ['ghost'] })).status).toBe(
      404
    );

    const many = (n: number, offset: number) =>
      Array.from({ length: n }, (_, i) => ({
        payload: deriveManualCodeFromQr({ discriminator: 100 + offset + i, passcode: 10000000 + (offset + i) * 7 }),
      }));
    const six = (await call(ctx, 'POST', '/api/v1/devices', { codes: many(6, 0) })).body;
    const five = (await call(ctx, 'POST', '/api/v1/devices', { codes: many(5, 6) })).body;
    const tooMany = await call(ctx, 'POST', '/api/v1/devices/merge', { targetId: six.id, sourceIds: [five.id] });
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error.code).toBe('TOO_MANY_CODES');
    // Nothing changed.
    expect((await call(ctx, 'GET', '/api/v1/devices')).body).toHaveLength(3);
  });
});
