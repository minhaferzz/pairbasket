import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_VAULT_SCHEMA_SQL,
  VaultError,
  VaultStore,
  betterSqliteDb,
  encodeHomeKitQr,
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
      expect(device!.external).toEqual([{ source: 'my-sheet', id: 'pantry-light' }]);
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
          .map((d) => d.external[0]!.source)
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
      expect(store.listDevices()[0]!.external).toEqual([{ source: 'homeassistant', id: 'kitchen-1' }]);
    });

    it('find the device after its code changes, and claim a device first matched by code', () => {
      const saved = store.createDevice({ name: 'Plug', codes: [{ payload: MATTER_A }] });
      expect(outcomes(run([{ id: 'plug', codes: [code(MATTER_A)] }]))).toEqual(['saved']);
      expect(store.getDevice(saved.id)!.external).toEqual([{ source: '', id: 'plug' }]);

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

    it('from a second system join the device’s id from the first, and find it from then on', () => {
      run([{ id: 'light.pantry', codes: [code(MATTER_A)] }], { source: 'homeassistant' });
      const [device] = store.listDevices();
      // Matched by code: the device has no id from hubitat yet, so it takes this one.
      expect(outcomes(run([{ id: '42', codes: [code(MATTER_A)] }], { source: 'hubitat' }))).toEqual(['saved']);
      expect(store.getDevice(device!.id)!.external).toEqual([
        { source: 'homeassistant', id: 'light.pantry' },
        { source: 'hubitat', id: '42' },
      ]);
      // Each system's id finds it, even after its code changes.
      const fixed = run([{ id: '42', codes: [code(MATTER_A), code(MATTER_B)] }], {
        source: 'hubitat',
        strategy: 'overwrite',
      });
      expect(fixed.entries[0]).toMatchObject({ outcome: 'updated', deviceId: device!.id });
      expect(outcomes(run([{ id: 'light.pantry', codes: [code(MATTER_B)] }], { source: 'homeassistant' }))).toEqual([
        'saved',
      ]);
      expect(store.listDevices()).toHaveLength(1);
    });

    it('join a device in Trash too, which keeps its ids', () => {
      run([{ id: 'light.pantry', codes: [code(MATTER_A)] }], { source: 'homeassistant' });
      const [device] = store.listDevices();
      store.softDelete([device!.id]);
      expect(outcomes(run([{ id: '42', codes: [code(MATTER_A)] }], { source: 'hubitat' }))).toEqual(['inTrash']);
      expect(store.getDevice(device!.id, { includeDeleted: true })!.external).toHaveLength(2);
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
    expect(trashed).toMatchObject({ name: 'Old', external: [{ source: 'my-sheet', id: 'lamp' }] });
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

  it('matched by id, with a code another device has, needs checking and changes nothing', () => {
    run([{ id: 'lamp', codes: [code(MATTER_A)], name: 'Lamp' }], { source: 'my-sheet' });
    const lamp = store.listDevices().find((d) => d.name === 'Lamp')!;
    store.softDelete([lamp.id]);
    const plug = store.createDevice({ name: 'Plug', codes: [{ payload: MATTER_B }] });

    const result = run([{ id: 'lamp', codes: [code(MATTER_A), code(MATTER_B)], name: 'Renamed' }], {
      source: 'my-sheet',
      strategy: 'overwrite',
    });
    expect(result.entries[0]).toMatchObject({ outcome: 'check', deviceId: plug.id });
    expect(store.getDevice(lamp.id, { includeDeleted: true })).toMatchObject({ name: 'Lamp' });
    expect(store.getDevice(lamp.id, { includeDeleted: true })!.deletedAt).not.toBeNull();
  });

  it('undoes a device the vault refuses part way: not restored, no id, no new area', () => {
    const saved = store.createDevice({ name: 'Old', codes: [{ payload: MATTER_A }] });
    store.softDelete([saved.id]);
    vi.spyOn(store, 'updateDevice').mockImplementationOnce(() => {
      throw new VaultError('DUPLICATE_PAYLOAD', 'Refused.');
    });

    const result = run([{ id: 'lamp', codes: [code(MATTER_A)], name: 'Back', area: 'Porch' }], {
      source: 'my-sheet',
      strategy: 'overwrite',
    });
    expect(result.entries[0]).toMatchObject({ outcome: 'invalid', reason: 'Refused.' });
    expect(result.areasCreated).toBe(0);
    const device = store.getDevice(saved.id, { includeDeleted: true })!;
    expect(device.deletedAt).not.toBeNull();
    expect(device.external).toEqual([]);
    expect(store.listAreas().map((a) => a.name)).not.toContain('Porch');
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

    store.updateDevice(old.id, { external: [{ source: 'my-sheet', id: null }] });
    expect(store.getDevice(old.id)!.external).toEqual([]);
    expect(outcomes(run(replaced, { source: 'my-sheet' }))).toEqual(['new']);
  });

  it('stop at 20 systems on a device, so its backup still restores', () => {
    const device = store.createDevice({ name: 'Hub', codes: [{ payload: MATTER_A }] });
    const links = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ source: `system-${from + i}`, id: String(from + i) }));
    store.updateDevice(device.id, { external: links(0, 20) });
    expect(() => store.updateDevice(device.id, { external: links(20, 1) })).toThrow(
      expect.objectContaining({ code: 'TOO_MANY_EXTERNAL_IDS' })
    );
    // Replacing one it has, or forgetting one and adding another, is fine.
    store.updateDevice(device.id, { external: [{ source: 'system-0', id: 'new' }] });
    store.updateDevice(device.id, { external: [{ source: 'system-1', id: null }, ...links(20, 1)] });
    expect(store.getDevice(device.id)!.external).toHaveLength(20);
    // Sync leaves a system past the limit out, as it does an id another device has.
    expect(store.applyExternalChanges(device.id, links(21, 2))).toEqual(['system-21', 'system-22']);
    expect(store.getDevice(device.id)!.external).toHaveLength(20);
    expect(() => store.importBundle(store.exportBundle('test'), { dryRun: true, strategy: 'skip' })).not.toThrow();
  });

  it('travel in a backup, every system’s, and come back on restore', () => {
    run([{ id: 'pantry-light', codes: [code(MATTER_A)] }], { source: 'my-sheet' });
    run([{ id: '42', codes: [code(MATTER_A)] }], { source: 'hubitat' });
    const both = [
      { source: 'hubitat', id: '42' },
      { source: 'my-sheet', id: 'pantry-light' },
    ];
    const bundle = store.exportBundle('test');
    expect(bundle.devices[0]!.external).toEqual(both);

    // Through JSON, as a backup file.
    const restored = makeStore();
    restored.importBundle(JSON.parse(JSON.stringify(bundle)), { dryRun: false, strategy: 'skip' });
    expect(restored.listDevices()[0]!.external).toEqual(both);

    // Restoring onto a device that has an id from one of them keeps its own, and adds the other.
    const other = makeStore();
    const mine = other.createDevice({ codes: [{ payload: MATTER_A }] });
    other.updateDevice(mine.id, { external: [{ source: 'hubitat', id: '7' }] });
    other.importBundle(bundle, { dryRun: false, strategy: 'overwrite' });
    expect(other.getDevice(mine.id)!.external).toEqual([
      { source: 'hubitat', id: '7' },
      { source: 'my-sheet', id: 'pantry-light' },
    ]);
  });

  it('all move to the kept device when devices are merged, the kept device’s own winning', () => {
    run([{ id: 'plug', codes: [code(MATTER_A)] }]);
    run([{ id: 'plug-ha', codes: [code(MATTER_A)] }], { source: 'homeassistant' });
    const scripted = store.listDevices()[0]!;
    const kept = store.createDevice({ name: 'Kept', codes: [{ payload: MATTER_B }] });
    store.updateDevice(kept.id, { external: [{ source: 'homeassistant', id: 'kept-ha' }] });
    store.mergeDevices(kept.id, [scripted.id]);
    expect(store.getDevice(kept.id)!.external).toEqual([
      { source: '', id: 'plug' },
      { source: 'homeassistant', id: 'kept-ha' },
    ]);
    expect(store.getDevice(scripted.id, { includeDeleted: true })!.external).toEqual([]);
    expect(run([{ id: 'plug', codes: [code(MATTER_A)] }]).entries[0]).toMatchObject({
      outcome: 'saved',
      deviceId: kept.id,
    });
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

  it('does not match distinct HomeKit QR payloads or multi-code devices onto an unrelated shared HomeKit code', () => {
    const qr1 = encodeHomeKitQr({ setupCode: HOMEKIT, setupId: 'AA11', category: 7 });
    const qr2 = encodeHomeKitQr({ setupCode: HOMEKIT, setupId: 'BB22', category: 7 });
    const first = store.createDevice({ name: 'Unit 1', codes: [{ payload: qr1 }] });

    const resQr = run([{ id: 'unit-2', name: 'Unit 2', codes: [{ payload: qr2 }] }], {
      source: 'homekit',
      strategy: 'overwrite',
    });
    expect(outcomes(resQr)).toEqual(['new']);
    expect(store.listDevices()).toHaveLength(2);
    expect(store.getDevice(first.id)!.codes).toHaveLength(1);

    const third = store.createDevice({ name: 'Shared manual', codes: [{ payload: HOMEKIT, protocol: 'homekit' }] });
    const resMulti = run([{ id: 'unit-3', name: 'Combo device', codes: [code(MATTER_A), code(HOMEKIT, 'homekit')] }], {
      source: 'homekit',
      strategy: 'overwrite',
    });
    expect(outcomes(resMulti)).toEqual(['new']);
    expect(store.listDevices()).toHaveLength(4);
    expect(store.getDevice(third.id)!.codes).toHaveLength(1);
  });
});
