import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { zipStream } from '../src/routes/backups.js';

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
  vi.restoreAllMocks();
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
  it('holds vault.json and the photos', async () => {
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

  it('reads each file only when the download is ready for it, and leaves out missing ones', async () => {
    const read: string[] = [];
    const file = (name: string, data: Uint8Array | null) => ({
      name,
      compress: name.endsWith('.json'),
      read: async () => {
        read.push(name);
        return data;
      },
    });
    const photo = new Uint8Array(256 * 1024).fill(7);
    const stream = zipStream([
      file('vault.json', new TextEncoder().encode('{"devices":[]}')),
      file('uploads/a.jpg', photo),
      file('uploads/gone.jpg', null),
      file('uploads/b.jpg', photo),
    ]);
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    const first = await reader.read();
    chunks.push(first.value!);
    // The download has taken one chunk: at most the next file has been read, not the rest.
    expect(read).not.toContain('uploads/b.jpg');

    for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(r.value);
    const files = unzipSync(Buffer.concat(chunks));
    expect(Object.keys(files)).toEqual(['vault.json', 'uploads/a.jpg', 'uploads/b.jpg']);
    expect(files['uploads/b.jpg']).toEqual(photo);
    expect(new TextDecoder().decode(files['vault.json'])).toBe('{"devices":[]}');
  });
});

describe('backup snapshots', () => {
  it('runs one at a time: a second request meanwhile gets the same snapshot', async () => {
    const ctx = server();
    const [a, b] = await Promise.all([ctx.backup.runSnapshot('manual'), ctx.backup.runSnapshot('scheduled')]);
    expect(a.status).toBe('success');
    expect(b.id).toBe(a.id);
    const files = fs.readdirSync(ctx.config.backupsDir).sort();
    expect(files).toEqual([a.filePath, a.filePath!.replace(/\.db$/, '.json')]);
    // The next one, even in the same millisecond, gets a name of its own.
    const c = await ctx.backup.runSnapshot();
    expect(c.filePath).not.toBe(a.filePath);
    expect(fs.readdirSync(ctx.config.backupsDir)).toHaveLength(4);
  });

  it('a failure leaves no partial files, and logs what went wrong without the server’s paths', async () => {
    const ctx = server();
    vi.spyOn(fsp, 'rename').mockRejectedValueOnce(
      Object.assign(new Error(`ENOSPC: no space left on device, rename '${ctx.config.backupsDir}/x'`), {
        code: 'ENOSPC',
      })
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await ctx.backup.runSnapshot();
    expect(failed.status).toBe('failed');
    expect(failed.errorMessage).toBe('The disk is full.');
    expect(fs.readdirSync(ctx.config.backupsDir)).toEqual([]);
    expect(ctx.backup.listLogs()[0]!.errorMessage).toBe('The disk is full.');
  });

  it('shutdown can wait for a snapshot being written', async () => {
    const ctx = server();
    const running = ctx.backup.runSnapshot();
    await ctx.backup.idle();
    await expect(running).resolves.toMatchObject({ status: 'success' });
  });
});
