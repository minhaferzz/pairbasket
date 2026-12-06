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
    expect(pantry).toMatchObject({ externalSource: 'homeassistant', externalId: 'light.pantry' });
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

  it('keeps one device per id and source in the database itself', () => {
    const ctx = server();
    const { sqlite } = ctx.dbHandle;
    const insert = sqlite.prepare(
      `INSERT INTO devices (id, name, created_at, updated_at, external_source, external_id)
       VALUES (?, NULL, '2026-12-01', '2026-12-01', 'homeassistant', 'light.pantry')`
    );
    insert.run('a');
    expect(() => insert.run('b')).toThrow(/UNIQUE/);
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

    const linked = await call(ctx, 'PATCH', `/api/v1/devices/${first.id}`, { external });
    expect(linked.status).toBe(200);
    expect(linked.body).toMatchObject({ externalSource: 'homeassistant', externalId: external.id });

    const taken = await call(ctx, 'PATCH', `/api/v1/devices/${second.id}`, { external });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: 'EXTERNAL_ID_TAKEN' });

    const forgotten = await call(ctx, 'PATCH', `/api/v1/devices/${first.id}`, { external: null });
    expect(forgotten.body).toMatchObject({ externalSource: null, externalId: null });
  });
});
