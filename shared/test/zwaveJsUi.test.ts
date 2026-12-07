import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CURRENT_VAULT_SCHEMA_SQL,
  VaultStore,
  betterSqliteDb,
  encodeZWaveQr,
  readZWaveJsUiEntries,
  uuidv7,
} from '../src/index.js';

const DSK_A = '18234-50219-33781-04456-29903-61127-08845-52390';
const DSK_B = '40001-11111-22222-33333-44444-55555-00666-07777';
const DSK_C = '00042-65535-00000-12345-54321-09876-11223-34455';
const DSK_D = '51234-00001-00002-00003-00004-00005-00006-00007';

/**
 * Shaped like a real `provisioningEntries.json` from Z-Wave JS UI's SmartStart page: its rows,
 * with fields PairBasket doesn't use (and `status` inverted by the page).
 */
const FILE = [
  {
    dsk: DSK_A,
    securityClasses: [0, 1],
    requestedSecurityClasses: [0, 1],
    status: true,
    name: 'Front door lock',
    location: 'Entry',
    manufacturerId: 0x0371,
    productType: 2,
    productId: 7,
    applicationVersion: '1.2',
    manufacturer: 'Aeotec',
    label: 'ZWA011',
    description: 'Door/Window Sensor 7',
    protocol: 0,
    supportedProtocols: [0],
  },
  // No name: the product label stands in for it. Location in a different case reuses the area.
  { dsk: DSK_B, status: false, location: 'entry', label: 'ZEN32', manufacturer: 'Zooz', nodeId: 12 },
  // Nothing but the DSK.
  { dsk: DSK_C },
  { dsk: '12345', name: 'Only the PIN' },
  { dsk: DSK_A, name: 'Front door lock (again)' },
];

let store: VaultStore;

beforeEach(() => {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(CURRENT_VAULT_SCHEMA_SQL);
  let clock = Date.parse('2026-12-01T00:00:00.000Z');
  store = new VaultStore(betterSqliteDb(sqlite), {
    newId: () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n))),
    now: () => new Date((clock += 1000)).toISOString(),
  });
});

const run = (entries: unknown, dryRun = false) => store.importZWaveJsUi(entries, { dryRun, appVersion: 'test' });

describe('Z-Wave JS UI SmartStart import', () => {
  it('reads names, locations, maker and model, and the PIN', () => {
    const read = readZWaveJsUiEntries(FILE);
    expect(read[0]).toEqual({
      index: 0,
      dsk: DSK_A,
      pin: '18234',
      name: 'Front door lock',
      location: 'Entry',
      manufacturer: 'Aeotec',
      model: 'ZWA011',
    });
    expect(read[1]).toMatchObject({ name: 'ZEN32', model: 'ZEN32', location: 'entry' });
    expect(read[2]).toMatchObject({ name: null, location: null, manufacturer: null, model: null });
    expect(read[3]).toMatchObject({ dsk: null, pin: null });
  });

  it('previews entry by entry without saving anything', () => {
    const preview = run(FILE, true);
    expect(preview).toMatchObject({
      dryRun: true,
      totalInFile: 5,
      added: 3,
      skipped: 1,
      invalid: 1,
      restored: 0,
      areasCreated: 1,
    });
    expect(preview.entries.map((e) => e.outcome)).toEqual(['new', 'new', 'new', 'invalid', 'repeat']);
    expect(preview.entries[0]).toMatchObject({ pin: '18234', name: 'Front door lock' });
    expect(store.listDevices()).toHaveLength(0);
    expect(store.listAreas()).toHaveLength(0);
  });

  it('imports each DSK as a typed Z-Wave code, placed in one area per location', () => {
    const result = run(FILE);
    expect(result).toMatchObject({ dryRun: false, added: 3, skipped: 1, invalid: 1, areasCreated: 1 });
    const areas = store.listAreas();
    expect(areas.map((a) => a.name)).toEqual(['Entry']);
    const devices = store.listDevices();
    expect(devices).toHaveLength(3);
    const lock = devices.find((d) => d.name === 'Front door lock')!;
    expect(lock).toMatchObject({ areaId: areas[0]!.id, manufacturer: 'Aeotec', model: 'ZWA011' });
    expect(lock.codes).toMatchObject([{ protocol: 'zwave', qrPayload: null, manualCode: DSK_A }]);
    expect(devices.find((d) => d.name === 'ZEN32')!.areaId).toBe(areas[0]!.id);

    // Importing the same file again changes nothing.
    const again = run(FILE);
    expect(again.entries.map((e) => e.outcome)).toEqual(['saved', 'saved', 'saved', 'invalid', 'repeat']);
    expect(again).toMatchObject({ added: 0, areasCreated: 0 });
    expect(store.listDevices()).toHaveLength(3);
  });

  it('matches a DSK already saved, scanned from the sticker or typed, and leaves the device as it is', () => {
    const scanned = store.createDevice({
      name: 'My lock',
      codes: [{ payload: encodeZWaveQr({ dsk: DSK_A, manufacturerId: 0x0371, productType: 2, productId: 7 }) }],
    });
    store.createDevice({ name: 'Typed', codes: [{ payload: DSK_B.replaceAll('-', ''), protocol: 'zwave' }] });

    const result = run([{ dsk: DSK_A, name: 'Renamed', location: 'Garage' }, { dsk: DSK_B }, { dsk: DSK_D }]);
    expect(result.entries.map((e) => e.outcome)).toEqual(['saved', 'saved', 'new']);
    // No area for a device that was left alone.
    expect(result.areasCreated).toBe(0);
    expect(store.listAreas()).toHaveLength(0);
    expect(store.getDevice(scanned.id)).toMatchObject({ name: 'My lock', areaId: null });
  });

  it('reuses an area with the same name, and brings a device back from Trash', () => {
    const office = store.createArea({ name: 'Office' });
    const trashed = store.createDevice({ name: 'Old', codes: [{ payload: DSK_C, protocol: 'zwave' }] });
    store.softDelete([trashed.id]);

    const result = run([
      { dsk: DSK_D, location: 'office' },
      { dsk: DSK_C, name: 'Sensor' },
    ]);
    expect(result.entries.map((e) => e.outcome)).toEqual(['new', 'inTrash']);
    expect(result).toMatchObject({ added: 1, restored: 1, areasCreated: 0 });
    expect(store.listAreas()).toHaveLength(1);
    const devices = store.listDevices();
    expect(devices.find((d) => d.codes[0]!.manualCode === DSK_D)!.areaId).toBe(office.id);
    expect(store.getDevice(trashed.id)).toMatchObject({ name: 'Sensor' });
  });

  it('preserves QR payload, secondary codes, tags, category and notes when restoring from Trash', () => {
    const cat = store.listCategories()[0]?.id ?? store.createCategory({ name: 'Sensors' }).id;
    const qr = encodeZWaveQr({ dsk: DSK_C, manufacturerId: 0x0371, productType: 2, productId: 7 });
    const trashed = store.createDevice({
      name: 'Original',
      categoryId: cat,
      notes: 'Hold button 5s',
      tagNames: ['Front', 'Security'],
      codes: [{ payload: qr }, { payload: '482-91-357', protocol: 'homekit' }],
    });
    store.softDelete([trashed.id]);

    const result = run([{ dsk: DSK_C, name: 'Updated name', location: 'Hallway' }]);
    expect(result).toMatchObject({ restored: 1, areasCreated: 1 });

    const restored = store.getDevice(trashed.id)!;
    expect(restored.name).toBe('Updated name');
    expect(restored.categoryId).toBe(cat);
    expect(restored.notes).toBe('Hold button 5s');
    expect(restored.tags.map((t) => t.name)).toEqual(['Front', 'Security']);
    expect(restored.codes).toHaveLength(2);
    expect(restored.codes[0]!.qrPayload).toBe(qr);
    expect(restored.codes[1]!.manualCode).toBe('482-91-357');
  });

  it('leaves a device in Trash when another of its codes is on a live device, and says so', () => {
    const trashed = store.createDevice({
      name: 'Old',
      codes: [
        { payload: DSK_C, protocol: 'zwave' },
        { payload: DSK_D, protocol: 'zwave' },
      ],
    });
    store.softDelete([trashed.id]);
    const live = store.createDevice({ name: 'Now has D', codes: [{ payload: DSK_D, protocol: 'zwave' }] });

    const preview = run([{ dsk: DSK_C, name: 'Sensor', location: 'Hallway' }], true);
    expect(preview.entries.map((e) => e.outcome)).toEqual(['trashBlocked']);

    const result = run([{ dsk: DSK_C, name: 'Sensor', location: 'Hallway' }]);
    expect(result.entries.map((e) => e.outcome)).toEqual(['trashBlocked']);
    expect(result).toMatchObject({ added: 0, restored: 0, skipped: 1, areasCreated: 0 });
    // Still in Trash, untouched; the live device keeps its code.
    expect(store.getDevice(trashed.id, { includeDeleted: true })).toMatchObject({ name: 'Old' });
    expect(store.getDevice(trashed.id, { includeDeleted: true })!.deletedAt).not.toBeNull();
    expect(store.getDevice(live.id)!.codes[0]!.manualCode).toBe(DSK_D);
    expect(store.listAreas()).toHaveLength(0);
  });

  it('brings back the device deleted last when several in Trash have the DSK', () => {
    const ids: string[] = [];
    for (const name of ['First', 'Second', 'Third']) {
      const device = store.createDevice({ name, codes: [{ payload: DSK_C, protocol: 'zwave' }] });
      store.softDelete([device.id]);
      ids.push(device.id);
    }
    // Deleted out of creation order: the second one last.
    store.restore(ids[1]!);
    store.softDelete([ids[1]!]);

    const result = run([{ dsk: DSK_C }]);
    expect(result.entries.map((e) => e.outcome)).toEqual(['inTrash']);
    expect(store.getDevice(ids[1]!)!.deletedAt).toBeNull();
    expect(
      store
        .listTrash()
        .map((d) => d.id)
        .sort()
    ).toEqual([ids[0]!, ids[2]!].sort());
  });

  it('refuses a file that isn’t a list of entries', () => {
    expect(() => run({ schemaVersion: 2 })).toThrow();
    expect(() => run([{ name: 'No DSK' }])).toThrow();
    expect(run([])).toMatchObject({ totalInFile: 0, added: 0, entries: [] });
  });
});
