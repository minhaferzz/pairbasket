import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CURRENT_VAULT_SCHEMA_SQL,
  VaultStore,
  betterSqliteDb,
  uuidv7,
  type ScriptImportOptions,
} from '../src/index.js';

const MATTER_A = '3497-011-2332';
const MATTER_B = '1003-040-6858';
const ZWAVE = '18234-50219-33781-04456-29903-61127-08845-52390';
/** A HomeKit setup code that several devices can share, as a default. */
const HOMEKIT = '031-45-154';

function makeStore() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(CURRENT_VAULT_SCHEMA_SQL);
  let clock = Date.parse('2026-12-01T00:00:00.000Z');
  return new VaultStore(betterSqliteDb(sqlite), {
    newId: () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n))),
    now: () => new Date((clock += 1000)).toISOString(),
  });
}

let store: VaultStore;

beforeEach(() => {
  store = makeStore();
});

const run = (devices: unknown, options: Partial<ScriptImportOptions> = {}) =>
  store.importDevices(devices, { dryRun: false, strategy: 'skip', source: '', ...options });
const outcomes = (result: ReturnType<typeof run>) => result.entries.map((e) => e.outcome);
const code = (payload: string, protocol?: 'matter' | 'homekit' | 'zwave') => ({ payload, protocol });

describe('Importing from a script', () => {
  it('adds devices from codes alone, and finds them again by code on the next run', () => {
    const file = [{ codes: [code(MATTER_A)] }, { codes: [code(ZWAVE)] }];
    const first = run(file);
    expect(outcomes(first)).toEqual(['new', 'new']);
    const lamp = store.listDevices().find((d) => d.codes[0]!.manualCode === MATTER_A)!;
    expect(first.entries[0]!.deviceId).toBe(lamp.id);

    const again = run(file);
    expect(outcomes(again)).toEqual(['saved', 'saved']);
    expect(store.listDevices()).toHaveLength(2);
  });

  it('places devices by area, category and tag names, creating the ones that don’t exist', () => {
    const kitchen = store.createArea({ name: 'Kitchen' });
    const result = run([
      { codes: [code(MATTER_A)], name: 'Lamp', area: 'kitchen', category: 'Lighting', tags: ['Thread'] },
      { codes: [code(MATTER_B)], area: 'Garage', category: 'Lighting' },
    ]);
    expect(result).toMatchObject({ areasCreated: 1, categoriesCreated: 1 });
    const lamp = store.listDevices().find((d) => d.name === 'Lamp')!;
    expect(lamp.areaId).toBe(kitchen.id);
    expect(lamp.tags.map((t) => t.name)).toEqual(['Thread']);
    expect(store.listAreas().map((a) => a.name)).toEqual(['Garage', 'Kitchen']);
  });

  it('previews exactly what the import then does, saving nothing', () => {
    const file = [
      { id: 'a', codes: [code(MATTER_A)], area: 'Office' },
      { id: 'b', codes: [code(MATTER_A)] },
      { codes: [code('not a code')] },
      { id: 'a', codes: [code(MATTER_B)] },
    ];
    const preview = run(file, { dryRun: true });
    expect(outcomes(preview)).toEqual(['new', 'repeat', 'invalid', 'repeat']);
    expect(preview.entries[0]!.deviceId).toBeNull();
    expect(preview.areasCreated).toBe(1);
    expect(store.listDevices()).toHaveLength(0);
    expect(store.listAreas()).toHaveLength(0);

    const real = run(file);
    expect(outcomes(real)).toEqual(outcomes(preview));
    expect(real.counts).toEqual(preview.counts);
  });

  describe('ids', () => {
    it('are kept as the device’s external id, never as PairBasket’s own', () => {
      run([{ id: 'pantry-light', codes: [code(MATTER_A)] }], { source: 'my-sheet' });
      const [device] = store.listDevices();
      expect(device!.id).not.toBe('pantry-light');
      expect(device).toMatchObject({ externalSource: 'my-sheet', externalId: 'pantry-light' });
    });

    it('never match one of your own devices, even when the id is the same', () => {
      const mine = store.createDevice({ name: 'My lock', notes: 'garage side', codes: [{ payload: MATTER_A }] });
      const result = run([{ id: mine.id, name: 'Their plug', codes: [code(MATTER_B)] }], { strategy: 'overwrite' });
      expect(outcomes(result)).toEqual(['new']);
      expect(store.getDevice(mine.id)).toMatchObject({ name: 'My lock', notes: 'garage side' });
      expect(store.getDevice(mine.id)!.codes.map((c) => c.manualCode)).toEqual([MATTER_A]);
    });

    it('are kept apart by source: the same id from two systems is two devices', () => {
      run([{ id: 'kitchen-1', codes: [code(MATTER_A)] }], { source: 'homeassistant' });
      const other = run([{ id: 'kitchen-1', codes: [code(MATTER_B)] }], { source: 'my-sheet' });
      expect(outcomes(other)).toEqual(['new']);
      expect(store.listDevices()).toHaveLength(2);
    });

    it('can come from each device, so one list combines systems', () => {
      const result = run(
        [
          { id: 'kitchen-1', source: 'HomeAssistant', codes: [code(MATTER_A)] },
          { id: 'kitchen-1', codes: [code(MATTER_B)] },
          { id: 'kitchen-1', source: 'homeassistant', codes: [code(MATTER_A)] },
        ],
        { source: 'my-sheet' }
      );
      // The same id from two systems is two devices; from the same system twice, a repeat.
      expect(result.entries.map((e) => [e.source, e.outcome])).toEqual([
        ['homeassistant', 'new'],
        ['my-sheet', 'new'],
        ['homeassistant', 'repeat'],
      ]);
      expect(result.source).toBe('my-sheet');
      expect(
        store
          .listDevices()
          .map((d) => d.externalSource)
          .sort()
      ).toEqual(['homeassistant', 'my-sheet']);

      // The next run finds each by its own source's id.
      const again = run([{ id: 'kitchen-1', source: 'homeassistant', codes: [code(MATTER_A)] }]);
      expect(outcomes(again)).toEqual(['saved']);
    });

    it('match a source in any case', () => {
      run([{ id: 'kitchen-1', codes: [code(MATTER_A)] }], { source: 'HomeAssistant' });
      const again = run([{ id: 'kitchen-1', codes: [code(MATTER_A), code(MATTER_B)] }], {
        source: 'homeassistant',
        strategy: 'overwrite',
      });
      expect(again).toMatchObject({ source: 'homeassistant', entries: [{ outcome: 'updated' }] });
      expect(store.listDevices()[0]).toMatchObject({ externalSource: 'homeassistant', externalId: 'kitchen-1' });
    });

    it('find the device after its code changes, and claim a device first matched by code', () => {
      const saved = store.createDevice({ name: 'Plug', codes: [{ payload: MATTER_A }] });
      expect(outcomes(run([{ id: 'plug', codes: [code(MATTER_A)] }]))).toEqual(['saved']);
      expect(store.getDevice(saved.id)!.externalId).toBe('plug');

      // The sticker was misread: the script now sends the right code alongside.
      const fixed = run([{ id: 'plug', codes: [code(MATTER_A), code(MATTER_B)] }], { strategy: 'overwrite' });
      expect(outcomes(fixed)).toEqual(['updated']);
      expect(store.getDevice(saved.id)!.codes.map((c) => c.manualCode)).toEqual([MATTER_A, MATTER_B]);
    });

    it('with none of the saved device’s codes is the wrong id: nothing changes, even with overwrite', () => {
      run([{ id: 'lock', name: 'Front lock', codes: [code(MATTER_A)] }]);
      const result = run([{ id: 'lock', name: 'Desk lamp', codes: [code(MATTER_B)] }], { strategy: 'overwrite' });
      expect(result.entries[0]).toMatchObject({ outcome: 'check', reason: expect.stringContaining('different codes') });
      expect(store.listDevices()).toHaveLength(1);
      expect(store.listDevices()[0]).toMatchObject({ name: 'Front lock' });
    });

    it('a code saved under another id from the same source needs checking', () => {
      run([{ id: 'one', codes: [code(MATTER_A)] }]);
      const result = run([{ id: 'two', codes: [code(MATTER_A)] }]);
      expect(result.entries[0]).toMatchObject({ outcome: 'check', reason: expect.stringContaining('one') });
    });
  });

  describe('typed HomeKit codes', () => {
    it('match when one saved device has the code', () => {
      store.createDevice({ name: 'Bridge', codes: [{ payload: HOMEKIT, protocol: 'homekit' }] });
      const result = run([{ codes: [code(HOMEKIT, 'homekit')] }]);
      expect(outcomes(result)).toEqual(['saved']);
      expect(outcomes(run([{ codes: [code(HOMEKIT, 'homekit')] }]))).toEqual(['saved']);
      expect(store.listDevices()).toHaveLength(1);
    });

    it('need checking when several saved devices share the code', () => {
      store.createDevice({ name: 'Bridge 1', codes: [{ payload: HOMEKIT, protocol: 'homekit' }] });
      store.createDevice({ name: 'Bridge 2', codes: [{ payload: HOMEKIT, protocol: 'homekit' }] });
      const result = run([{ codes: [code(HOMEKIT, 'homekit')] }]);
      expect(result.entries[0]).toMatchObject({ outcome: 'check', reason: expect.stringContaining('HomeKit') });
      expect(store.listDevices()).toHaveLength(2);
    });

    it('with ids, are several devices that keep matching their own', () => {
      const file = [
        { id: 'bridge-1', codes: [code(HOMEKIT, 'homekit')] },
        { id: 'bridge-2', codes: [code(HOMEKIT, 'homekit')] },
        { codes: [code(HOMEKIT, 'homekit')] },
      ];
      expect(outcomes(run(file))).toEqual(['new', 'new', 'repeat']);
      expect(outcomes(run(file))).toEqual(['saved', 'saved', 'repeat']);
      expect(store.listDevices()).toHaveLength(2);
    });
  });

  describe('overwrite', () => {
    it('writes the fields sent, keeps the ones left out, clears with null, and only adds codes', () => {
      const area = store.createArea({ name: 'Den' });
      const saved = store.createDevice({
        name: 'Lamp',
        areaId: area.id,
        notes: 'warm white',
        isFavorite: true,
        codes: [{ payload: MATTER_A }, { payload: '482-91-357', protocol: 'homekit' }],
        tagNames: ['Thread'],
      });
      const result = run([{ codes: [code(MATTER_A)], name: 'Desk lamp', notes: null, model: 'D26HD' }], {
        strategy: 'overwrite',
      });
      expect(outcomes(result)).toEqual(['updated']);
      expect(store.getDevice(saved.id)).toMatchObject({
        name: 'Desk lamp',
        notes: null,
        model: 'D26HD',
        areaId: area.id,
        isFavorite: true,
        tags: [{ name: 'Thread' }],
      });
      expect(store.getDevice(saved.id)!.codes).toHaveLength(2);
    });

    it('skip leaves a saved device as it is', () => {
      const saved = store.createDevice({ name: 'Lamp', codes: [{ payload: MATTER_A }] });
      run([{ codes: [code(MATTER_A)], name: 'Renamed' }]);
      expect(store.getDevice(saved.id)!.name).toBe('Lamp');
    });
  });

  it('leaves a device deleted in the app in Trash, unless overwriting', () => {
    const saved = store.createDevice({ name: 'Old', codes: [{ payload: MATTER_A }] });
    store.softDelete([saved.id]);
    const item = { id: 'lamp', codes: [code(MATTER_A)], name: 'Back' };

    expect(outcomes(run([item], { source: 'my-sheet' }))).toEqual(['inTrash']);
    const trashed = store.getDevice(saved.id, { includeDeleted: true })!;
    expect(trashed).toMatchObject({ name: 'Old', externalId: 'lamp' });
    expect(trashed.deletedAt).not.toBeNull();

    // Brought back on overwrite, with the new code added.
    const result = run([{ ...item, codes: [code(MATTER_A), code(MATTER_B)] }], {
      source: 'my-sheet',
      strategy: 'overwrite',
    });
    expect(outcomes(result)).toEqual(['restored']);
    expect(store.getDevice(saved.id)).toMatchObject({ name: 'Back', deletedAt: null });
    expect(store.getDevice(saved.id)!.codes).toHaveLength(2);
  });

  it('refuses a request that isn’t a list of devices, or has fields it doesn’t know', () => {
    expect(() => run({ devices: [] })).toThrow();
    expect(() => run([{ name: 'No codes' }])).toThrow();
    expect(() => run([{ codes: [code(MATTER_A)], areaId: 'kitchen' }])).toThrow();
    expect(() => run([], { source: 'not a source!' })).toThrow();
    expect(run([])).toMatchObject({ totalInFile: 0, entries: [] });
  });
});

describe('External ids elsewhere', () => {
  it('can be forgotten, so replaced hardware under the same id goes in as new', () => {
    run([{ id: 'hall-light', codes: [code(MATTER_A)] }], { source: 'my-sheet' });
    const old = store.listDevices()[0]!;
    const replaced = [{ id: 'hall-light', codes: [code(MATTER_B)] }];
    expect(outcomes(run(replaced, { source: 'my-sheet' }))).toEqual(['check']);

    store.updateDevice(old.id, { externalId: null });
    expect(store.getDevice(old.id)).toMatchObject({ externalSource: null, externalId: null });
    expect(outcomes(run(replaced, { source: 'my-sheet' }))).toEqual(['new']);
  });

  it('travel in a backup and come back on restore', () => {
    run([{ id: 'pantry-light', codes: [code(MATTER_A)] }], { source: 'my-sheet' });
    const bundle = store.exportBundle('test');
    expect(bundle.devices[0]).toMatchObject({ externalSource: 'my-sheet', externalId: 'pantry-light' });

    const restored = makeStore();
    restored.importBundle(bundle, { dryRun: false, strategy: 'skip' });
    expect(restored.listDevices()[0]).toMatchObject({ externalSource: 'my-sheet', externalId: 'pantry-light' });
  });

  it('move to the kept device when devices are merged', () => {
    run([{ id: 'plug', codes: [code(MATTER_A)] }]);
    const scripted = store.listDevices()[0]!;
    const kept = store.createDevice({ name: 'Kept', codes: [{ payload: MATTER_B }] });
    store.mergeDevices(kept.id, [scripted.id]);
    expect(store.getDevice(kept.id)!.externalId).toBe('plug');
    expect(store.getDevice(scripted.id, { includeDeleted: true })!.externalId).toBeNull();
    expect(outcomes(run([{ id: 'plug', codes: [code(MATTER_A)] }]))).toEqual(['saved']);
  });

  it('a backup whose device id matches one of yours, with none of its codes, no longer replaces it', () => {
    const mine = store.createDevice({ name: 'My lock', notes: 'garage side', codes: [{ payload: MATTER_A }] });
    const bundle = store.exportBundle('test');
    bundle.devices[0] = {
      ...bundle.devices[0]!,
      name: 'Their plug',
      notes: null,
      codes: [{ protocol: 'matter', qrPayload: null, manualCode: MATTER_B }],
    };
    const result = store.importBundle(bundle, { dryRun: false, strategy: 'overwrite' });
    expect(result).toMatchObject({ skipped: 1, updated: 0 });
    expect(store.getDevice(mine.id)).toMatchObject({ name: 'My lock', notes: 'garage side' });
    expect(store.getDevice(mine.id)!.codes.map((c) => c.manualCode)).toEqual([MATTER_A]);
  });
});
