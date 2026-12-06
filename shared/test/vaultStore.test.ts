import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CURRENT_VAULT_SCHEMA_SQL,
  VaultError,
  VaultStore,
  betterSqliteDb,
  lookupIdsFor,
  parsePairingInput,
  seedDefaultCategories,
  uuidv7,
  type SqlDb,
} from '../src/index.js';
import { computeVerhoeff } from '../src/matter/verhoeff.js';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const CHIP_MANUAL = '3497-011-2332';

/** The same adapter the server uses: better-sqlite3 behind the SqlDb interface. */
function openMemoryDb(): SqlDb {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(CURRENT_VAULT_SCHEMA_SQL);
  return betterSqliteDb(sqlite);
}

/** Valid 11-digit Matter manual codes, different from the CHIP test code. */
function matterManualCodes(count: number): string[] {
  const codes: string[] = [];
  for (let n = 1000; codes.length < count; n++) {
    const digits = `1${String(n).padStart(9, '0')}`.slice(0, 10);
    const code = digits + computeVerhoeff(digits);
    try {
      parsePairingInput(code, 'matter');
      codes.push(code);
    } catch {
      // not a valid passcode; try the next
    }
  }
  return codes;
}

const [M1, M2, M3, M4] = matterManualCodes(4);

let store: VaultStore;
let clock: number;

beforeEach(() => {
  const db = openMemoryDb();
  seedDefaultCategories(db);
  clock = Date.parse('2026-12-01T00:00:00.000Z');
  // Each call moves a second on, so updated_at order is predictable.
  store = new VaultStore(db, {
    newId: () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n))),
    now: () => new Date((clock += 1000)).toISOString(),
  });
});

const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    if (err instanceof VaultError) return { code: err.code, details: err.details, status: err.status };
    throw err;
  }
  throw new Error('expected a VaultError');
};

describe('uuidv7', () => {
  it('makes version 7 ids that sort by time', () => {
    const bytes = (n: number) => new Uint8Array(crypto.randomBytes(n));
    const a = uuidv7(bytes, 1_000);
    const b = uuidv7(bytes, 2_000);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});

describe('VaultStore devices', () => {
  it('creates a device with its Matter identity, trimmed fields and tags', () => {
    const device = store.createDevice({
      name: '  Desk lamp ',
      codes: [{ payload: CHIP_QR }],
      areaId: null,
      categoryId: 'cat_lighting',
      tagNames: ['Thread', 'thread', ' Wi-Fi '],
    });
    expect(device.name).toBe('Desk lamp');
    expect(device.codes).toHaveLength(1);
    expect(device.codes[0]).toMatchObject({ protocol: 'matter', manualCode: CHIP_MANUAL, qrPayload: CHIP_QR });
    expect(device.vendorId).not.toBeNull();
    expect(device.status).toBe('active');
    // Tag names match ignoring case, so "thread" reuses "Thread".
    expect(device.tags.map((t) => t.name)).toEqual(['Thread', 'Wi-Fi']);
  });

  it('uses the lookup for maker and model only when none were typed', () => {
    const lookup = { vendorName: 'Acme', productName: 'Bulb' };
    const a = store.createDevice({ codes: [{ payload: CHIP_QR }], model: 'Typed' }, { lookup });
    expect(a).toMatchObject({ manufacturer: 'Acme', model: 'Typed' });
    expect(lookupIdsFor([{ payload: CHIP_QR }])).toEqual({ vendorId: a.vendorId, productId: a.productId });
    expect(lookupIdsFor([{ payload: '123' }])).toBeNull();
  });

  it('keeps an id made elsewhere', () => {
    const id = uuidv7((n) => new Uint8Array(crypto.randomBytes(n)));
    expect(store.createDevice({ codes: [{ payload: M1! }] }, { id }).id).toBe(id);
  });

  it('refuses a code another live device holds, by QR or by digits', () => {
    const first = store.createDevice({ codes: [{ payload: CHIP_QR }] });
    expect(refusal(() => store.createDevice({ codes: [{ payload: CHIP_QR }] }))).toEqual({
      code: 'DUPLICATE_PAYLOAD',
      status: 409,
      details: { existingDeviceId: first.id },
    });
    expect(refusal(() => store.createDevice({ codes: [{ payload: CHIP_MANUAL }] })).code).toBe('DUPLICATE_PAYLOAD');
  });

  it('lets a typed HomeKit setup code repeat, but reports it', () => {
    const a = store.createDevice({ codes: [{ payload: '482-91-357', protocol: 'homekit' }] });
    const b = store.createDevice({ codes: [{ payload: '482-91-357', protocol: 'homekit' }] });
    expect(b.id).not.toBe(a.id);
    const owner = store.findCodeOwner(parsePairingInput('482-91-357', 'homekit'));
    expect(owner).toMatchObject({ blocking: false });
  });

  it('refuses unreadable codes, repeated codes and missing areas', () => {
    expect(refusal(() => store.createDevice({ codes: [{ payload: '12345' }] })).code).toBe('INVALID_PAIRING_CODE');
    expect(refusal(() => store.createDevice({ codes: [{ payload: M1! }, { payload: M1! }] })).code).toBe(
      'INVALID_PAIRING_CODE'
    );
    expect(refusal(() => store.createDevice({ codes: [{ payload: M1! }], areaId: 'gone' }))).toMatchObject({
      code: 'INVALID_REFERENCE',
      details: { field: 'areaId', id: 'gone' },
    });
  });

  it('updates fields and replaces codes: kept by id in the order sent, new ones after', () => {
    const device = store.createDevice({ codes: [{ payload: M1! }, { payload: M2! }], notes: 'keep' });
    const [c1, c2] = device.codes;
    const updated = store.updateDevice(device.id, {
      name: 'Renamed',
      codes: [{ id: c2!.id }, { payload: M3! }],
      tagNames: ['Outdoor'],
    });
    expect(updated.name).toBe('Renamed');
    expect(updated.notes).toBe('keep');
    expect(updated.codes.map((c) => c.id).slice(0, 1)).toEqual([c2!.id]);
    expect(updated.codes.map((c) => c.manualCode.replace(/\D/g, ''))).toEqual([M2, M3]);
    expect(updated.codes.some((c) => c.id === c1!.id)).toBe(false);
    expect(updated.tags.map((t) => t.name)).toEqual(['Outdoor']);
    // The removed code is free again.
    expect(store.createDevice({ codes: [{ payload: M1! }] }).id).toBeTruthy();
  });

  it('refuses an update with a code that is not on the device', () => {
    const device = store.createDevice({ codes: [{ payload: M1! }] });
    expect(refusal(() => store.updateDevice(device.id, { codes: [{ id: 'nope' }] })).code).toBe('NOT_FOUND');
  });

  it('adds and removes codes, keeping at least one', () => {
    const device = store.createDevice({ codes: [{ payload: '482-91-357', protocol: 'homekit' }] });
    expect(device.vendorId).toBeNull();
    const withMatter = store.addCode(device.id, { payload: CHIP_QR });
    expect(withMatter.codes).toHaveLength(2);
    expect(withMatter.vendorId).not.toBeNull();
    // The same code twice on one device is refused, even a non-blocking HomeKit one.
    expect(refusal(() => store.addCode(device.id, { payload: '482-91-357', protocol: 'homekit' })).code).toBe(
      'DUPLICATE_PAYLOAD'
    );
    const matterCode = withMatter.codes[1]!;
    const back = store.removeCode(device.id, matterCode.id);
    expect(back.codes).toHaveLength(1);
    expect(back.vendorId).toBeNull();
    expect(refusal(() => store.removeCode(device.id, back.codes[0]!.id)).code).toBe('LAST_CODE');
  });

  it('moves updatedAt forward on every edit, even within one millisecond', () => {
    const frozen = new VaultStore(openMemoryDb(), {
      newId: () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n))),
      now: () => '2026-12-01T00:00:00.000Z',
    });
    const created = frozen.createDevice({ codes: [{ payload: M1! }] });
    const edited = frozen.updateDevice(created.id, { name: 'Lamp' });
    const withCode = frozen.addCode(created.id, { payload: M2! });
    const without = frozen.removeCode(created.id, withCode.codes[1]!.id);
    const stamps = [created, edited, withCode, without].map((d) => d.updatedAt);
    expect(stamps).toEqual([...stamps].sort());
    expect(new Set(stamps).size).toBe(4);
  });

  it('lists with filters and the shared search', () => {
    const kitchen = store.createArea({ name: 'Kitchen' });
    store.createDevice({ name: 'Lamp', codes: [{ payload: M1! }], areaId: kitchen.id, categoryId: 'cat_lighting' });
    store.createDevice({ name: 'Plug', codes: [{ payload: '482-91-357', protocol: 'homekit' }], tagNames: ['Thread'] });
    expect(store.listDevices().map((d) => d.name)).toEqual(['Plug', 'Lamp']);
    expect(store.listDevices({ q: 'kitchen' }).map((d) => d.name)).toEqual(['Lamp']);
    expect(store.listDevices({ protocol: 'homekit' }).map((d) => d.name)).toEqual(['Plug']);
    expect(store.listDevices({ tag: 'thread' }).map((d) => d.name)).toEqual(['Plug']);
    expect(store.listDevices({ unsorted: true }).map((d) => d.name)).toEqual(['Plug']);
    expect(store.stats()).toMatchObject({ total: 2, unsorted: 1, trashed: 0 });
  });
});

describe('VaultStore Trash', () => {
  it('moves to Trash, frees the code, and shows up in delta sync', () => {
    const device = store.createDevice({ codes: [{ payload: M1! }] });
    const before = store.stats().lastModified!;
    expect(store.softDelete([device.id, device.id, 'nope'])).toEqual([device.id]);
    expect(store.getDevice(device.id)).toBeNull();
    expect(store.listTrash().map((d) => d.id)).toEqual([device.id]);
    const delta = store.listDevices({ updatedSince: before });
    expect(delta.map((d) => [d.id, Boolean(d.deletedAt)])).toEqual([[device.id, true]]);
    expect(store.createDevice({ codes: [{ payload: M1! }] })).toBeTruthy();
  });

  it('restores, unless a live device took the code meanwhile', () => {
    const a = store.createDevice({ codes: [{ payload: M1! }] });
    const b = store.createDevice({ codes: [{ payload: M2! }] });
    store.softDelete([a.id, b.id]);
    const replacement = store.createDevice({ codes: [{ payload: M1! }] });
    expect(store.restoreMany([a.id, b.id])).toEqual({
      restored: [b.id],
      conflicts: [{ id: a.id, existingDeviceId: replacement.id }],
    });
    expect(store.restore('nope')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('purges only trashed devices, by id, by age or all', () => {
    const a = store.createDevice({ codes: [{ payload: M1! }], name: 'a' });
    const b = store.createDevice({ codes: [{ payload: M2! }], name: 'b' });
    const live = store.createDevice({ codes: [{ payload: M3! }], name: 'live' });
    store.softDelete([a.id]);
    const cutoff = new Date(clock + 500).toISOString();
    store.softDelete([b.id]);
    expect(store.purge({ ids: [live.id] })).toEqual([]);
    expect(store.purge({ olderThan: cutoff }).map((p) => p.id)).toEqual([a.id]);
    expect(store.purge().map((p) => p.id)).toEqual([b.id]);
    expect(store.getDevice(live.id)).not.toBeNull();
    expect(store.getDevice(a.id, { includeDeleted: true })).toBeNull();
  });
});

describe('VaultStore bulk changes and merge', () => {
  it('bulk updates live devices only and adds tags', () => {
    const a = store.createDevice({ codes: [{ payload: M1! }] });
    const b = store.createDevice({ codes: [{ payload: M2! }], tagNames: ['Keep'] });
    const gone = store.createDevice({ codes: [{ payload: M3! }] });
    store.softDelete([gone.id]);
    expect(store.bulkUpdate([a.id, b.id, gone.id], { status: 'storage', addTags: ['New', 'new'] })).toBe(2);
    expect(store.getDevice(b.id)!.tags.map((t) => t.name)).toEqual(['Keep', 'New']);
    expect(store.getDevice(a.id)!.status).toBe('storage');
    expect(refusal(() => store.bulkUpdate([a.id], { areaId: 'gone' })).code).toBe('INVALID_REFERENCE');
  });

  it('merges codes, fills empty fields, combines notes and tags, and trashes the others', () => {
    const area = store.createArea({ name: 'Hall' });
    const target = store.createDevice({ codes: [{ payload: CHIP_QR }], notes: 'A', tagNames: ['One'] });
    const source = store.createDevice({
      name: 'Hall light',
      codes: [{ payload: '482-91-357', protocol: 'homekit' }],
      areaId: area.id,
      notes: 'B',
      tagNames: ['Two'],
      isFavorite: true,
    });
    const merged = store.mergeDevices(target.id, [source.id, target.id]);
    expect(merged.codes.map((c) => c.protocol)).toEqual(['matter', 'homekit']);
    expect(merged).toMatchObject({ name: 'Hall light', areaId: area.id, notes: 'A\n\nB', isFavorite: true });
    expect(merged.tags.map((t) => t.name)).toEqual(['One', 'Two']);
    expect(store.listTrash().map((d) => d.id)).toEqual([source.id]);
    // A typed HomeKit code may repeat, so that source can come back.
    expect(store.restore(source.id)).toEqual({ ok: true });
  });

  it('keeps a merged-away device in Trash while the merged one holds its blocking code', () => {
    const target = store.createDevice({ codes: [{ payload: M1! }] });
    const source = store.createDevice({ codes: [{ payload: M2! }] });
    store.mergeDevices(target.id, [source.id]);
    expect(store.restore(source.id)).toEqual({ ok: false, reason: 'duplicate', existingDeviceId: target.id });
  });

  it('copies a photo only through the callback, and refuses empty or oversized merges', () => {
    const target = store.createDevice({ codes: [{ payload: M1! }] });
    const source = store.createDevice({ codes: [{ payload: M2! }] });
    store.setPhotoPath(source.id, 'sticker', 'source-sticker.jpg');
    const merged = store.mergeDevices(target.id, [source.id], (from, id, kind) => `${id}-${kind}-from-${from}`);
    expect(merged.stickerImagePath).toBe(`${target.id}-sticker-from-source-sticker.jpg`);
    expect(refusal(() => store.mergeDevices(target.id, [target.id])).code).toBe('NOTHING_TO_MERGE');
    expect(refusal(() => store.mergeDevices(target.id, ['nope'])).code).toBe('NOT_FOUND');
  });
});

describe('VaultStore areas, categories and tags', () => {
  it('refuses duplicate names ignoring case, and clears a deleted area from its devices', () => {
    const area = store.createArea({ name: 'Kitchen' });
    expect(refusal(() => store.createArea({ name: ' kitchen ' })).code).toBe('DUPLICATE_AREA');
    expect(refusal(() => store.createCategory({ name: 'lighting' })).code).toBe('DUPLICATE_CATEGORY');
    expect(store.updateArea(area.id, { floor: 'Ground' })).toMatchObject({ name: 'Kitchen', floor: 'Ground' });
    const device = store.createDevice({ codes: [{ payload: M1! }], areaId: area.id });
    store.deleteArea(area.id);
    const after = store.getDevice(device.id)!;
    expect(after.areaId).toBeNull();
    expect(after.updatedAt > device.updatedAt).toBe(true);
  });

  it('renames a tag, or merges it into the tag that already has the name', () => {
    const a = store.createDevice({ codes: [{ payload: M1! }], tagNames: ['Thred'] });
    store.createDevice({ codes: [{ payload: M2! }], tagNames: ['Thread'] });
    const thred = a.tags[0]!;
    const result = store.renameTag(thred.id, { name: 'thread' });
    expect(result).toMatchObject({ name: 'Thread', merged: true });
    expect(store.listTags().map((t) => t.name)).toEqual(['Thread']);
    expect(store.getDevice(a.id)!.tags.map((t) => t.name)).toEqual(['Thread']);
    expect(store.renameTag(result.id, { name: 'Thread 1.4' })).toMatchObject({ merged: false });
    expect(store.createTag({ name: 'THREAD 1.4' }).id).toBe(result.id);
  });

  it('moves lastModified when a list changes', () => {
    store.createDevice({ codes: [{ payload: M1! }] });
    const before = store.stats().lastModified!;
    store.createCategory({ name: 'Garden' });
    expect(store.stats().lastModified! > before).toBe(true);
  });
});

describe('VaultStore export and import', () => {
  it('round-trips into an empty vault, matching areas and categories by name', () => {
    const kitchen = store.createArea({ name: 'Kitchen' });
    store.createDevice({
      name: 'Lamp',
      codes: [{ payload: CHIP_QR }, { payload: '482-91-357', protocol: 'homekit' }],
      areaId: kitchen.id,
      categoryId: 'cat_lighting',
      tagNames: ['Thread'],
    });
    const bundle = store.exportBundle('test');
    expect(bundle.devices[0]!.codes).toHaveLength(2);

    const otherDb = openMemoryDb();
    const other = new VaultStore(otherDb, { newId: () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n))) });
    other.createArea({ name: 'KITCHEN' });
    other.createCategory({ name: 'lighting', icon: null });
    const preview = other.importBundle(bundle, { dryRun: true, strategy: 'skip' });
    // "Lighting" matches by name; the other eight default categories are new here.
    expect(preview).toMatchObject({ added: 1, areasCreated: 0, categoriesCreated: 8 });
    expect(other.listDevices()).toHaveLength(0);

    other.importBundle(bundle, { dryRun: false, strategy: 'skip' });
    const [lamp] = other.listDevices();
    expect(lamp!.areaId).toBe(other.listAreas()[0]!.id);
    expect(lamp!.tags.map((t) => t.name)).toEqual(['Thread']);
    expect(lamp!.codes).toHaveLength(2);
  });

  it('skips or overwrites matches, and brings trashed devices back', () => {
    const lamp = store.createDevice({ name: 'Lamp', codes: [{ payload: M1! }] });
    const plug = store.createDevice({ name: 'Plug', codes: [{ payload: M2! }] });
    const bundle = store.exportBundle('test');
    store.updateDevice(lamp.id, { name: 'Changed' });
    store.softDelete([plug.id]);

    expect(store.importBundle(bundle, { dryRun: false, strategy: 'skip' })).toMatchObject({
      skipped: 1,
      restored: 1,
    });
    expect(store.getDevice(lamp.id)!.name).toBe('Changed');
    expect(store.getDevice(plug.id)!.name).toBe('Plug');

    expect(store.importBundle(bundle, { dryRun: false, strategy: 'overwrite' })).toMatchObject({ updated: 2 });
    expect(store.getDevice(lamp.id)!.name).toBe('Lamp');
  });

  it('skips a file device whose code a different live device now holds', () => {
    const lamp = store.createDevice({ codes: [{ payload: M4! }] });
    const bundle = store.exportBundle('test');
    store.softDelete([lamp.id]);
    store.createDevice({ codes: [{ payload: M4! }] });
    expect(store.importBundle(bundle, { dryRun: false, strategy: 'overwrite' })).toMatchObject({ skipped: 1 });
  });

  it('rejects adding a duplicate HomeKit manual code to a device even when another device holds it', () => {
    store.createDevice({ name: 'Plug A', codes: [{ payload: '482-91-357', protocol: 'homekit' }] });
    const plugB = store.createDevice({ name: 'Plug B', codes: [{ payload: '482-91-357', protocol: 'homekit' }] });
    expect(() => store.addCode(plugB.id, { payload: '482-91-357', protocol: 'homekit' })).toThrow(VaultError);
  });

  it('importBundle dry-run matches real-run counts on intra-file duplicates and enforces field/code limits', () => {
    const d1 = store.createDevice({ name: 'First', codes: [{ payload: M1! }] });
    const bundle = store.exportBundle('test');
    store.purge({ ids: store.softDelete([d1.id]) });

    const duplicate = { ...bundle.devices[0]!, id: 'dup-id-2' };
    const withDup = { ...bundle, devices: [bundle.devices[0]!, duplicate] };
    const preview = store.importBundle(withDup, { dryRun: true, strategy: 'skip' });
    const actual = store.importBundle(withDup, { dryRun: false, strategy: 'skip' });
    expect(preview).toMatchObject({ added: actual.added, skipped: actual.skipped });
    expect(actual).toMatchObject({ added: 1, skipped: 1 });

    const oversized = {
      ...bundle,
      devices: [{ ...bundle.devices[0]!, name: 'x'.repeat(200) }],
    };
    expect(() => store.importBundle(oversized, { dryRun: false, strategy: 'skip' })).toThrow();
  });
});
