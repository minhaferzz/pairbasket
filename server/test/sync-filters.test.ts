import { deriveManualCodeFromQr, isIncomplete, matchesSearch, type Device } from '@pairbasket/shared';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrations.js';
import { DCL_HIT_TTL_MS, DCL_MISS_TTL_MS, DCL_UNREACHABLE_BACKOFF_MS, DclService } from '../src/services/dcl.js';

const tempDirs: string[] = [];
const activeContexts: ServerContext[] = [];

function createTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-test-'));
  tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({ dataDir: dir, dclLookupEnabled: false, autoJsonMirror: false, webDistDir: path.join(dir, 'none') })
  );
  activeContexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (activeContexts.length > 0) activeContexts.pop()!.close();
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const json = (body: unknown) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
let codeSeq = 0;
/** A fresh valid manual code per call (unique pairing codes are enforced). */
const nextCode = () => deriveManualCodeFromQr({ discriminator: 100 + codeSeq, passcode: 20000000 + codeSeq++ });

async function post<T = any>(ctx: ServerContext, url: string, body: unknown): Promise<T> {
  const res = await ctx.app.request(url, { method: 'POST', ...json(body) });
  expect(res.status, `${url} ${await res.clone().text()}`).toBeLessThan(300);
  return (await res.json()) as T;
}
const get = async <T = any>(ctx: ServerContext, url: string): Promise<T> =>
  (await (await ctx.app.request(url)).json()) as T;
const tick = () => new Promise((r) => setTimeout(r, 5));

/** A complete version 1 export device row (the import path for older files); tests override only what they care about. */
const exportDevice = (over: Record<string, unknown>) => ({
  protocol: 'matter',
  name: null,
  qrPayload: null,
  manualCode: null,
  vendorId: null,
  productId: null,
  categoryId: null,
  roomId: null, // version 1 exports call areas rooms
  locationDetail: null,
  manufacturer: null,
  model: null,
  serialNumber: null,
  status: 'active',
  isFavorite: false,
  notes: null,
  purchaseDate: null,
  tags: [],
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  ...over,
});

describe('DCL lookup caching (MV-10)', () => {
  function setup() {
    const sqlite = new Database(':memory:');
    runMigrations(sqlite);
    let clock = Date.parse('2026-06-01T00:00:00.000Z');
    const calls: string[] = [];
    let respond: (url: string) => Promise<Response> = async () => new Response('', { status: 404 });
    const dcl = new DclService(
      sqlite,
      true,
      (url) => {
        calls.push(url);
        return respond(url);
      },
      () => clock
    );
    return {
      dcl,
      calls,
      advance: (ms: number) => (clock += ms),
      setResponder: (fn: typeof respond) => (respond = fn),
      close: () => sqlite.close(),
    };
  }
  const found = async (url: string) =>
    url.includes('vendorinfo')
      ? Response.json({ vendorInfo: { vendorName: 'Acme' } })
      : Response.json({ model: { productName: 'Smart Plug', deviceTypeId: 266 } });

  it('caches a "not found" answer, and re-checks it after a day', async () => {
    const t = setup();
    expect((await t.dcl.lookup(4660, 1)).source).toBe('none');
    expect(t.calls).toHaveLength(2);

    await t.dcl.lookup(4660, 1);
    expect(t.calls).toHaveLength(2); // served from the negative cache

    t.advance(DCL_MISS_TTL_MS + 1);
    t.setResponder(found);
    expect(await t.dcl.lookup(4660, 1)).toMatchObject({
      vendorName: 'Acme',
      productName: 'Smart Plug',
      source: 'live',
    });
    expect(t.calls).toHaveLength(4);
    t.close();
  });

  it('keeps hits for 30 days, and serves stale names if the refresh fails', async () => {
    const t = setup();
    t.setResponder(found);
    await t.dcl.lookup(4660, 2);
    t.advance(DCL_HIT_TTL_MS - 1000);
    expect((await t.dcl.lookup(4660, 2)).source).toBe('cache');
    expect(t.calls).toHaveLength(2);

    t.advance(2000);
    t.setResponder(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await t.dcl.lookup(4660, 2)).toMatchObject({ vendorName: 'Acme', source: 'cache' });
    t.close();
  });

  it('never caches a network failure as "not found", and backs off instead of stalling every parse', async () => {
    const t = setup();
    t.setResponder(async () => new Response('busy', { status: 503 }));
    expect((await t.dcl.lookup(4660, 3)).source).toBe('none');
    expect(t.calls).toHaveLength(2);

    // Within the backoff: no network at all, for any product.
    await t.dcl.lookup(4660, 3);
    await t.dcl.lookup(4660, 4);
    expect(t.calls).toHaveLength(2);

    // After it, the product is looked up again (nothing was cached) and found.
    t.advance(DCL_UNREACHABLE_BACKOFF_MS + 1);
    t.setResponder(found);
    expect((await t.dcl.lookup(4660, 3)).source).toBe('live');
    t.close();
  });

  it('shares one request between concurrent lookups of the same product', async () => {
    const t = setup();
    t.setResponder(found);
    const [a, b, c] = await Promise.all([t.dcl.lookup(4660, 5), t.dcl.lookup(4660, 5), t.dcl.lookup(4660, 5)]);
    expect(t.calls).toHaveLength(2);
    expect([a, b, c].every((r) => r.vendorName === 'Acme')).toBe(true);
    t.close();
  });
});

describe('Import matches areas and categories by name (MV-05)', () => {
  it('maps another instance\'s "Kitchen" onto this vault\'s Kitchen instead of duplicating it', async () => {
    const ctx = createTestServer();
    const kitchen = await post(ctx, '/api/v1/areas', { name: 'Kitchen' });

    const bundle = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      appVersion: '1.0.0',
      rooms: [
        { id: 'other-kitchen', name: 'kitchen ', floor: null, icon: null, sortOrder: 0 },
        { id: 'other-garage', name: 'Garage', floor: null, icon: null, sortOrder: 1 },
        { id: 'other-garage-2', name: 'GARAGE', floor: null, icon: null, sortOrder: 2 },
      ],
      categories: [{ id: 'other-lighting', name: 'lighting', icon: null, color: null }],
      tags: [],
      devices: [
        exportDevice({
          id: 'imp-1',
          name: 'Toaster',
          manualCode: nextCode(),
          roomId: 'other-kitchen',
          categoryId: 'other-lighting',
        }),
        exportDevice({ id: 'imp-2', name: 'Door', manualCode: nextCode(), roomId: 'other-garage-2' }),
      ],
    };

    const dry = await post(ctx, '/api/v1/import?dryRun=true&strategy=skip', bundle);
    expect(dry).toMatchObject({ areasCreated: 1, categoriesCreated: 0, added: 2 });
    await post(ctx, '/api/v1/import?dryRun=false&strategy=skip', bundle);

    const areas = await get<any[]>(ctx, '/api/v1/areas');
    expect(areas.map((r) => r.name).sort()).toEqual(['Garage', 'Kitchen']);
    const garage = areas.find((r) => r.name === 'Garage');

    const devices = await get<any[]>(ctx, '/api/v1/devices');
    expect(devices.find((d) => d.id === 'imp-1')).toMatchObject({ areaId: kitchen.id, categoryId: 'cat_lighting' });
    expect(devices.find((d) => d.id === 'imp-2')).toMatchObject({ areaId: garage.id });
  });
});

describe('Sync signals cover taxonomy changes (MV-06)', () => {
  it('moves lastModified when an area is renamed or a category is added', async () => {
    const ctx = createTestServer();
    const area = await post(ctx, '/api/v1/areas', { name: 'Den' });
    const before = (await get(ctx, '/api/v1/meta')).lastModified;
    await tick();
    await ctx.app.request(`/api/v1/areas/${area.id}`, { method: 'PATCH', ...json({ name: 'Study' }) });
    const afterRename = (await get(ctx, '/api/v1/meta')).lastModified;
    expect(afterRename > before).toBe(true);
    await tick();
    await post(ctx, '/api/v1/categories', { name: 'Garden' });
    expect((await get(ctx, '/api/v1/meta')).lastModified > afterRename).toBe(true);
  });

  it('reports devices changed by an area, category or tag delete to delta sync', async () => {
    const ctx = createTestServer();
    const area = await post(ctx, '/api/v1/areas', { name: 'Attic' });
    const inArea = await post(ctx, '/api/v1/devices', { codes: [{ payload: nextCode() }], areaId: area.id });
    const inCat = await post(ctx, '/api/v1/devices', { codes: [{ payload: nextCode() }], categoryId: 'cat_locks' });
    const tagged = await post(ctx, '/api/v1/devices', { codes: [{ payload: nextCode() }], tagNames: ['Zigbee'] });
    const untouched = await post(ctx, '/api/v1/devices', { codes: [{ payload: nextCode() }] });
    const tags = await get<any[]>(ctx, '/api/v1/tags');

    await tick();
    const since = new Date().toISOString();
    await tick();
    await ctx.app.request(`/api/v1/areas/${area.id}`, { method: 'DELETE' });
    await ctx.app.request('/api/v1/categories/cat_locks', { method: 'DELETE' });
    await ctx.app.request(`/api/v1/tags/${tags.find((t) => t.name === 'Zigbee').id}`, { method: 'DELETE' });

    const delta = await get<any[]>(ctx, `/api/v1/devices?updatedSince=${encodeURIComponent(since)}`);
    const byId = new Map(delta.map((d) => [d.id, d]));
    expect(byId.get(inArea.id)?.areaId).toBeNull();
    expect(byId.get(inCat.id)?.categoryId).toBeNull();
    expect(byId.get(tagged.id)?.tags).toEqual([]);
    expect(byId.has(untouched.id)).toBe(false);
  });

  it("shows newly imported devices to delta sync even when the file's timestamps are old", async () => {
    const ctx = createTestServer();
    const since = new Date().toISOString();
    await tick();
    await post(ctx, '/api/v1/import?dryRun=false&strategy=skip', {
      schemaVersion: 1,
      exportedAt: '2025-01-01T00:00:00.000Z',
      appVersion: '1.0.0',
      rooms: [],
      categories: [],
      tags: [],
      devices: [
        exportDevice({
          id: 'old-1',
          name: 'Old',
          manualCode: nextCode(),
          createdAt: '2024-03-01T00:00:00.000Z',
          updatedAt: '2024-03-02T00:00:00.000Z',
        }),
      ],
    });
    const delta = await get<any[]>(ctx, `/api/v1/devices?updatedSince=${encodeURIComponent(since)}`);
    expect(delta.map((d) => d.id)).toEqual(['old-1']);
    expect(delta[0].createdAt).toBe('2024-03-01T00:00:00.000Z');
  });
});

describe('Tag hydration (MV-09)', () => {
  it('returns the right tags for one device and for a large batch', async () => {
    const ctx = createTestServer();
    const { sqlite } = ctx.dbHandle;
    const now = new Date().toISOString();
    sqlite.prepare("INSERT INTO tags (id, name) VALUES ('t-even', 'Even'), ('t-odd', 'Odd'), ('t-all', 'All')").run();
    const insertDevice = sqlite.prepare('INSERT INTO devices (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)');
    const link = sqlite.prepare('INSERT INTO device_tags (device_id, tag_id) VALUES (?, ?)');
    sqlite.transaction(() => {
      for (let i = 0; i < 620; i++) {
        insertDevice.run(`d${i}`, `Device ${i}`, now, now);
        link.run(`d${i}`, i % 2 === 0 ? 't-even' : 't-odd');
        link.run(`d${i}`, 't-all');
      }
    })();

    // Large batch (above the IN-list threshold): full-scan path.
    const all = await get<any[]>(ctx, '/api/v1/devices');
    expect(all).toHaveLength(620);
    for (const d of all) {
      const n = Number(d.id.slice(1));
      expect(d.tags.map((t: any) => t.name)).toEqual(['All', n % 2 === 0 ? 'Even' : 'Odd']);
    }
    // Single device: scoped path.
    expect((await get(ctx, '/api/v1/devices/d7')).tags.map((t: any) => t.name)).toEqual(['All', 'Odd']);
    // Small filtered batch: scoped path.
    const filtered = await get<any[]>(ctx, '/api/v1/devices?tag=Even&q=Device 1');
    expect(filtered.every((d) => d.tags.some((t: any) => t.name === 'Even'))).toBe(true);
  });
});

describe('Server filters agree with the web client (MV-14)', () => {
  it('?q= and ?unsorted= return exactly what the shared predicates select', async () => {
    const ctx = createTestServer();
    const kitchen = await post(ctx, '/api/v1/areas', { name: 'Küche' });
    const specs = [
      { name: 'Ceiling Light', areaId: kitchen.id, categoryId: 'cat_lighting', tagNames: ['Thread'] },
      { name: 'Plug_A 100%', categoryId: 'cat_plugs', notes: 'Behind the TV' },
      { name: null, areaId: kitchen.id, tagNames: ['Home Assistant'] },
      { name: 'Old Sensor', status: 'retired' },
      { name: 'Door Lock', areaId: kitchen.id, categoryId: 'cat_locks', manufacturer: 'Acme', status: 'storage' },
      { name: '   ', model: 'X-100' },
    ];
    for (const spec of specs) await post(ctx, '/api/v1/devices', { codes: [{ payload: nextCode() }], ...spec });

    const all = await get<Device[]>(ctx, '/api/v1/devices');
    const areas = new Map((await get<any[]>(ctx, '/api/v1/areas')).map((r) => [r.id, r.name]));
    const cats = new Map((await get<any[]>(ctx, '/api/v1/categories')).map((c) => [c.id, c.name]));
    const ids = (list: Device[]) => list.map((d) => d.id).sort();

    for (const q of [
      'küche',
      'KÜCHE',
      'thread',
      'home assistant',
      'lighting',
      '100%',
      '_',
      'plug_a',
      'tv',
      'acme',
      'x-100',
      'light küche',
      'zzz',
      '%',
    ]) {
      const server = await get<Device[]>(ctx, `/api/v1/devices?q=${encodeURIComponent(q)}`);
      const local = all.filter((d) =>
        matchesSearch(d, q, {
          areaName: d.areaId ? areas.get(d.areaId) : null,
          categoryName: d.categoryId ? cats.get(d.categoryId) : null,
        })
      );
      expect(ids(server), `q=${q}`).toEqual(ids(local));
    }
    // Spot-check the cases the old SQL LIKE got wrong.
    expect((await get<Device[]>(ctx, '/api/v1/devices?q=k%C3%BCche')).length).toBe(3); // area name
    expect((await get<Device[]>(ctx, '/api/v1/devices?q=%25')).map((d) => d.name)).toEqual(['Plug_A 100%']); // literal %

    const unsorted = await get<Device[]>(ctx, '/api/v1/devices?unsorted=true');
    expect(ids(unsorted)).toEqual(ids(all.filter(isIncomplete)));
    expect(unsorted.some((d) => d.status === 'retired')).toBe(false);
    expect((await get(ctx, '/api/v1/meta')).unsortedCount).toBe(all.filter(isIncomplete).length);
  });
});
