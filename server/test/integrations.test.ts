import { encodeZWaveQr } from '@pairbasket/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const DSK = '18234-50219-33781-04456-29903-61127-08845-52390';
const OTHER_DSK = '40001-11111-22222-33333-44444-55555-00666-07777';

const tempDirs: string[] = [];
const contexts: ServerContext[] = [];

function server(overrides: Parameters<typeof loadConfig>[0] = {}): ServerContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-integrations-'));
  tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({
      dataDir: dir,
      dclLookupEnabled: false,
      autoJsonMirror: false,
      webDistDir: path.join(dir, 'none'),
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
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

describe('Import from Z-Wave JS UI', () => {
  it('previews entry by entry, then imports the entries sent', async () => {
    const ctx = server();
    // Scanned from the sticker earlier: the import leaves it alone.
    await call(ctx, 'POST', '/api/v1/devices', {
      name: 'Scanned',
      codes: [{ payload: encodeZWaveQr({ dsk: OTHER_DSK, manufacturerId: 1, productType: 2, productId: 3 }) }],
    });
    const file = [
      { dsk: DSK, name: 'Front door lock', location: 'Entry', manufacturer: 'Aeotec', label: 'ZWA011', status: true },
      { dsk: OTHER_DSK, name: 'Hallway switch' },
      { dsk: '12345' },
    ];

    const preview = await call(ctx, 'POST', '/api/v1/import/zwave-js-ui?dryRun=true', file);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ dryRun: true, totalInFile: 3, added: 1, skipped: 1, invalid: 1 });
    expect(preview.body.entries).toEqual([
      {
        index: 0,
        name: 'Front door lock',
        location: 'Entry',
        manufacturer: 'Aeotec',
        model: 'ZWA011',
        pin: '18234',
        outcome: 'new',
      },
      expect.objectContaining({ index: 1, outcome: 'saved' }),
      expect.objectContaining({ index: 2, pin: null, outcome: 'invalid' }),
    ]);
    // The full DSK isn't sent back.
    expect(JSON.stringify(preview.body)).not.toContain(DSK);
    expect((await call(ctx, 'GET', '/api/v1/devices')).body).toHaveLength(1);

    const done = await call(ctx, 'POST', '/api/v1/import/zwave-js-ui', [file[0]]);
    expect(done.body).toMatchObject({ dryRun: false, added: 1, areasCreated: 1 });
    const devices = (await call(ctx, 'GET', '/api/v1/devices')).body;
    const lock = devices.find((d: any) => d.name === 'Front door lock');
    expect(lock.codes).toMatchObject([{ protocol: 'zwave', qrPayload: null, manualCode: DSK }]);
    const areas = (await call(ctx, 'GET', '/api/v1/areas')).body;
    expect(areas.find((a: any) => a.id === lock.areaId).name).toBe('Entry');
  });

  it('refuses a file that isn’t Z-Wave JS UI’s list', async () => {
    const ctx = server();
    const notAList = await call(ctx, 'POST', '/api/v1/import/zwave-js-ui?dryRun=true', { schemaVersion: 2 });
    expect(notAList.status).toBe(400);
    const noDsk = await call(ctx, 'POST', '/api/v1/import/zwave-js-ui?dryRun=true', [{ name: 'Lock' }]);
    expect(noDsk.status).toBe(400);
  });

  it('lists the sites allowed to frame PairBasket in its settings', async () => {
    const ctx = server({ frameAncestors: ['http://homeassistant.local:8123'] });
    expect((await call(ctx, 'GET', '/api/v1/settings')).body.frameAncestors).toEqual([
      'http://homeassistant.local:8123',
    ]);
  });
});

describe('Import from a script', () => {
  const LAMP = '3497-011-2332';
  const PLUG = '1003-040-6858';

  it('previews, imports, and finds the same devices on the next run by their ids', async () => {
    const ctx = server();
    const file = [
      { id: 'light.pantry', codes: [{ payload: LAMP }], name: 'Pantry light', area: 'Kitchen', tags: ['Thread'] },
      { id: 'switch.kettle', codes: [{ payload: PLUG }], category: 'Plugs' },
      { codes: [{ payload: 'nope' }] },
    ];

    const preview = await call(ctx, 'POST', '/api/v1/import/devices?dryRun=true&source=homeassistant', file);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      dryRun: true,
      source: 'homeassistant',
      areasCreated: 1,
      categoriesCreated: 0,
    });
    expect(preview.body.entries.map((e: any) => e.outcome)).toEqual(['new', 'new', 'invalid']);
    expect((await call(ctx, 'GET', '/api/v1/devices')).body).toHaveLength(0);

    const result = await call(ctx, 'POST', '/api/v1/import/devices?source=homeassistant', file);
    expect(result.body.counts).toMatchObject({ new: 2, invalid: 1 });
    const devices = (await call(ctx, 'GET', '/api/v1/devices')).body as any[];
    const pantry = devices.find((d) => d.name === 'Pantry light');
    expect(pantry.external).toEqual([{ source: 'homeassistant', id: 'light.pantry' }]);
    expect(pantry.id).toBe(result.body.entries[0].deviceId);

    // Overwrite writes only what's sent.
    const again = await call(ctx, 'POST', '/api/v1/import/devices?source=homeassistant&strategy=overwrite', [
      { id: 'light.pantry', codes: [{ payload: LAMP }], notes: 'Above the shelf' },
    ]);
    expect(again.body.entries[0]).toMatchObject({ outcome: 'updated', deviceId: pantry.id });
    const updated = (await call(ctx, 'GET', `/api/v1/devices/${pantry.id}`)).body;
    expect(updated).toMatchObject({ name: 'Pantry light', notes: 'Above the shelf' });
  });

  it('refuses a body that isn’t a list of devices, unknown fields, and a bad source', async () => {
    const ctx = server();
    expect((await call(ctx, 'POST', '/api/v1/import/devices', { devices: [] })).status).toBe(400);
    expect(
      (await call(ctx, 'POST', '/api/v1/import/devices', [{ codes: [{ payload: LAMP }], areaId: 'kitchen' }])).status
    ).toBe(400);
    expect((await call(ctx, 'POST', '/api/v1/import/devices?source=no%20spaces', [])).status).toBe(400);
  });

  it('keeps one device per id and source, and one id per source on a device, in the database itself', () => {
    const ctx = server();
    const { sqlite } = ctx.dbHandle;
    const device = sqlite.prepare(
      `INSERT INTO devices (id, name, created_at, updated_at) VALUES (?, NULL, '2026-12-01', '2026-12-01')`
    );
    device.run('a');
    device.run('b');
    const link = sqlite.prepare('INSERT INTO device_external_ids (device_id, source, external_id) VALUES (?, ?, ?)');
    link.run('a', 'homeassistant', 'light.pantry');
    // Another device with that id from that source.
    expect(() => link.run('b', 'homeassistant', 'light.pantry')).toThrow(/UNIQUE/);
    // A second id from that source on the same device.
    expect(() => link.run('a', 'homeassistant', 'light.kitchen')).toThrow(/UNIQUE/);
    // The same id from another source, and another source's id on the same device, are fine.
    link.run('b', 'hubitat', 'light.pantry');
    link.run('a', 'hubitat', '42');
    // Deleting a device for good drops its ids.
    sqlite.prepare('DELETE FROM devices WHERE id = ?').run('a');
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM device_external_ids WHERE device_id = 'a'").get()).toEqual({
      n: 0,
    });
  });

  it('adds a second system’s id to a device that has one from another system', async () => {
    const ctx = server();
    await call(ctx, 'POST', '/api/v1/import/devices?source=homeassistant', [
      { id: 'light.pantry', codes: [{ payload: LAMP }] },
    ]);
    const result = await call(ctx, 'POST', '/api/v1/import/devices?source=hubitat', [
      { id: '42', codes: [{ payload: LAMP }] },
    ]);
    expect(result.body.entries[0]).toMatchObject({ outcome: 'saved' });
    const [device] = (await call(ctx, 'GET', '/api/v1/devices')).body as any[];
    expect(device.external).toEqual([
      { source: 'homeassistant', id: 'light.pantry' },
      { source: 'hubitat', id: '42' },
    ]);
    // The second system's id finds it again.
    const again = await call(ctx, 'POST', '/api/v1/import/devices?source=hubitat', [
      { id: '42', codes: [{ payload: LAMP }] },
    ]);
    expect(again.body.entries[0]).toMatchObject({ outcome: 'saved', deviceId: device.id });
  });
});

describe('Linking a device to Home Assistant', () => {
  it('sets a link, refuses one another device has with 409, and forgets it', async () => {
    const ctx = server();
    const make = async (payload: string) =>
      (await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload }] })).body as { id: string };
    const first = await make(DSK);
    const second = await make(OTHER_DSK);
    const external = { source: 'homeassistant', id: '3f2a9c0d8b7e4f6a9c1d2e3f4a5b6c7d' };

    const linked = await call(ctx, 'PATCH', `/api/v1/devices/${first.id}`, { external: [external] });
    expect(linked.status).toBe(200);
    expect(linked.body.external).toEqual([external]);

    const taken = await call(ctx, 'PATCH', `/api/v1/devices/${second.id}`, { external: [external] });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: 'EXTERNAL_ID_TAKEN' });

    // Another system's id joins it; forgetting one leaves the other.
    const both = await call(ctx, 'PATCH', `/api/v1/devices/${first.id}`, {
      external: [{ source: 'hubitat', id: '42' }],
    });
    expect(both.body.external).toEqual([external, { source: 'hubitat', id: '42' }]);
    const forgotten = await call(ctx, 'PATCH', `/api/v1/devices/${first.id}`, {
      external: [{ source: 'homeassistant', id: null }],
    });
    expect(forgotten.body.external).toEqual([{ source: 'hubitat', id: '42' }]);
    // Two changes for one source are refused.
    const twice = await call(ctx, 'PATCH', `/api/v1/devices/${first.id}`, {
      external: [
        { source: 'hubitat', id: '1' },
        { source: 'hubitat', id: null },
      ],
    });
    expect(twice.status).toBe(400);
  });
});
