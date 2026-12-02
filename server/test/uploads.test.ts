import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { UploadsFolder } from '../src/services/uploads.js';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const tempDirs: string[] = [];
const contexts: ServerContext[] = [];

function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-uploads-'));
  tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({ dataDir: dir, dclLookupEnabled: false, autoJsonMirror: false, webDistDir: path.join(dir, 'no-web') })
  );
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length) contexts.pop()!.close();
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

async function json(ctx: ServerContext, method: string, url: string, body?: unknown) {
  const res = await ctx.app.request(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

function upload(ctx: ServerContext, deviceId: string) {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'x.png');
  return ctx.app.request(`/api/v1/devices/${encodeURIComponent(deviceId)}/images/sticker`, { method: 'POST', body: fd });
}

describe('ids that look like paths', () => {
  it('are refused when an app pushes them through sync', async () => {
    const ctx = server();
    const res = await json(ctx, 'POST', '/api/v1/sync/push', {
      clientId: 'phone-1',
      ops: [
        {
          opId: 'op-1',
          kind: 'device',
          op: 'upsert',
          id: '../escaped',
          fields: { name: 'x', codes: [{ payload: CHIP_QR }] },
        },
      ],
    });
    expect(res.status).toBe(400);
    expect(fs.readdirSync(ctx.config.dataDir).some((f) => f.includes('escaped'))).toBe(false);
  });

  it('are refused in a backup being restored', async () => {
    const ctx = server();
    const bundle = (await json(ctx, 'GET', '/api/v1/export')).body;
    bundle.areas.push({ id: '../../etc', name: 'Sneaky', floor: null, icon: null, sortOrder: 0 });
    const res = await json(ctx, 'POST', '/api/v1/import?dryRun=false&strategy=skip', bundle);
    expect(res.status).toBe(400);
  });
});

describe('photo files', () => {
  it('get random names inside the uploads folder, whatever the device id', async () => {
    const ctx = server();
    const device = (await json(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: CHIP_QR }] })).body;
    const res = await upload(ctx, device.id);
    expect(res.status).toBe(200);
    const { path: name } = (await res.json()) as { path: string };
    expect(name).toMatch(/^sticker-[0-9a-f-]{36}\.png$/);
    expect(name).not.toContain(device.id);
    expect(fs.existsSync(path.join(ctx.config.uploadsDir, name))).toBe(true);
  });
});

describe('UploadsFolder', () => {
  const folder = new UploadsFolder('/data/uploads');

  it('keeps every stored name inside the folder', () => {
    expect(folder.file('sticker-1.jpg')).toBe('/data/uploads/sticker-1.jpg');
    // A stored path is reduced to its file name.
    expect(folder.file('../../etc/passwd')).toBe('/data/uploads/passwd');
    expect(() => folder.file('..')).toThrow();
    expect(() => folder.file('')).toThrow();
    expect(folder.tryFile('.')).toBeNull();
  });

  it('names new photos at random, with a known image extension', () => {
    expect(folder.newName('device', '.PNG')).toMatch(/^device-[0-9a-f-]{36}\.png$/);
    expect(folder.newName('sticker', '.exe')).toMatch(/^sticker-[0-9a-f-]{36}\.jpg$/);
    expect(folder.newName('sticker', '.jpg')).not.toBe(folder.newName('sticker', '.jpg'));
  });
});
