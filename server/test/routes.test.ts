import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
// The smallest PNG: the signature and an IHDR chunk is enough for the type check.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');

const contexts: ServerContext[] = [];
const dirs: string[] = [];

function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-routes-'));
  dirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({ dataDir: dir, dclLookupEnabled: false, autoJsonMirror: true, webDistDir: path.join(dir, 'none') })
  );
  contexts.push(ctx);
  return ctx;
}

const json = (method: string, body?: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

afterEach(() => {
  while (contexts.length) contexts.pop()!.close();
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('the vault.json mirror', () => {
  it('follows every request that changed the vault, and only those', async () => {
    const ctx = server();
    const schedule = vi.spyOn(ctx.mirror, 'schedule');
    const { app } = ctx;

    // Reads, a dry run and an edit that changes nothing leave it alone.
    await app.request('/api/v1/devices');
    const lamp = await (await app.request('/api/v1/devices', json('POST', { codes: [{ payload: CHIP_QR }] }))).json();
    expect(schedule).toHaveBeenCalledTimes(1);
    const bundle = await (await app.request('/api/v1/export')).json();
    await app.request('/api/v1/import?dryRun=true', json('POST', bundle));
    await app.request('/api/v1/devices/bulk', json('POST', { ids: ['no-such-device'], status: 'retired' }));
    await app.request('/api/v1/parse', json('POST', { payload: CHIP_QR }));
    expect(schedule).toHaveBeenCalledTimes(1);

    // Each kind of change does: an area, a device edit, Trash, a sync push.
    await app.request('/api/v1/areas', json('POST', { name: 'Office' }));
    await app.request(`/api/v1/devices/${lamp.id}`, json('PATCH', { name: 'Lamp' }));
    await app.request(`/api/v1/devices/${lamp.id}`, { method: 'DELETE' });
    await app.request(
      '/api/v1/sync/push',
      json('POST', {
        clientId: 'phone-1',
        ops: [
          {
            opId: 'op-1',
            kind: 'tag',
            op: 'upsert',
            id: '01900000-0000-7000-8000-000000000001',
            fields: { name: 'Thread' },
          },
        ],
      })
    );
    expect(schedule).toHaveBeenCalledTimes(5);

    // A refused change (a duplicate name) changes nothing.
    await app.request('/api/v1/areas', json('POST', { name: 'Office' }));
    expect(schedule).toHaveBeenCalledTimes(5);
  });

  it('a photo upload counts as a change', async () => {
    const ctx = server();
    const schedule = vi.spyOn(ctx.mirror, 'schedule');
    const lamp = await (
      await ctx.app.request('/api/v1/devices', json('POST', { codes: [{ payload: CHIP_QR }] }))
    ).json();
    const form = new FormData();
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'sticker.png');
    const res = await ctx.app.request(`/api/v1/devices/${lamp.id}/images/sticker`, { method: 'POST', body: form });
    expect(res.status).toBe(200);
    expect(schedule).toHaveBeenCalledTimes(2);
  });
});

describe('the zip export', () => {
  it('holds vault.json and the photos, zipped off the main thread', async () => {
    const { app } = server();
    const lamp = await (
      await app.request('/api/v1/devices', json('POST', { name: 'Lamp', codes: [{ payload: CHIP_QR }] }))
    ).json();
    const form = new FormData();
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'sticker.png');
    const { path: photo } = await (
      await app.request(`/api/v1/devices/${lamp.id}/images/sticker`, { method: 'POST', body: form })
    ).json();

    const res = await app.request('/api/v1/export?format=zip');
    expect(res.headers.get('content-type')).toBe('application/zip');
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([`uploads/${photo}`, 'vault.json']);
    const vault = JSON.parse(new TextDecoder().decode(files['vault.json']));
    expect(vault.devices.map((d: { name: string }) => d.name)).toEqual(['Lamp']);
    expect(Buffer.from(files[`uploads/${photo}`]!)).toEqual(PNG);
  });
});
