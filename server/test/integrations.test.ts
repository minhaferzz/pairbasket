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
