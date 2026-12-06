import type { VaultStore } from '@pairbasket/shared';
import Database from 'better-sqlite3';
import type { SQLiteDatabase } from 'expo-sqlite';
import { beforeEach, describe, expect, it } from 'vitest';

import { prepareVaultDb, toSqlDb } from '../src/lib/localDb';
import { LocalVault } from '../src/lib/localVault';
import { makePhone, makeServer, memoryFiles, randomBytes } from './harness';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const HOMEKIT = '482-91-357';
/** A vault's contents, without the ids that differ per copy (code row ids), for comparing. */
function contents(store: VaultStore) {
  const device = (d: ReturnType<VaultStore['listDevices']>[number]) => ({
    id: d.id,
    name: d.name,
    areaId: d.areaId,
    categoryId: d.categoryId,
    model: d.model,
    notes: d.notes,
    status: d.status,
    deleted: Boolean(d.deletedAt),
    codes: d.codes.map((c) => `${c.protocol}:${c.qrPayload ?? c.manualCode}`),
    tags: d.tags.map((t) => t.id).sort(),
  });
  const byId = <T extends { id: string }>(a: T, b: T) => a.id.localeCompare(b.id);
  return {
    devices: [...store.listDevices(), ...store.listTrash()].map(device).sort(byId),
    areas: store
      .listAreas()
      .map(({ id, name }) => ({ id, name }))
      .sort(byId),
    categories: store
      .listCategories()
      .map(({ id, name }) => ({ id, name }))
      .sort(byId),
    tags: store.listTags().sort(byId),
  };
}

let server: ReturnType<typeof makeServer>;
let a: LocalVault;
let b: LocalVault;

/** Connects a phone that has nothing yet, and syncs it. */
async function connect(phone: LocalVault) {
  phone.sync.begin(phone.store, false);
  await phone.sync.run(server.transport);
}

beforeEach(async () => {
  server = makeServer();
  a = makePhone();
  b = makePhone();
  await connect(a);
  await connect(b);
});

describe('two phones and a server', () => {
  it('carry a device’s id from a script, and keep it when the phone edits the device', async () => {
    server.store.importDevices([{ id: 'light.pantry', codes: [{ payload: CHIP_QR }], name: 'Pantry' }], {
      source: 'homeassistant',
    });
    await a.sync.run(server.transport);
    const [pulled] = a.store.listDevices();
    expect(pulled!.external).toEqual([{ source: 'homeassistant', id: 'light.pantry' }]);

    await a.updateDevice(pulled!.id, { name: 'Pantry light' });
    await a.sync.run(server.transport);
    expect(server.store.getDevice(pulled!.id)).toMatchObject({
      name: 'Pantry light',
      external: [{ source: 'homeassistant', id: 'light.pantry' }],
    });
  });

  it('send ids set and forgotten on a phone, keeping ones the phone hasn’t heard of yet', async () => {
    server.store.importDevices([{ id: 'light.pantry', codes: [{ payload: CHIP_QR }], name: 'Pantry' }], {
      source: 'homeassistant',
    });
    await a.sync.run(server.transport);
    const [pulled] = a.store.listDevices();
    // Meanwhile a second system sends the same device to the server.
    server.store.importDevices([{ id: '42', codes: [{ payload: CHIP_QR }] }], { source: 'hubitat' });

    await a.updateDevice(pulled!.id, {
      external: [
        { source: 'homeassistant', id: null },
        { source: 'my-sheet', id: 'pantry' },
      ],
    });
    await a.sync.run(server.transport);
    const expected = [
      { source: 'hubitat', id: '42' },
      { source: 'my-sheet', id: 'pantry' },
    ];
    expect(server.store.getDevice(pulled!.id)!.external).toEqual(expected);
    expect(a.store.getDevice(pulled!.id)!.external).toEqual(expected);
    await b.sync.run(server.transport);
    expect(b.store.getDevice(pulled!.id)!.external).toEqual(expected);
  });

  it('end up with the same vault after editing offline, synced in either order', async () => {
    const lamp = await a.createDevice({ name: 'Lamp', codes: [{ payload: CHIP_QR }] });
    await a.sync.run(server.transport);
    await b.sync.run(server.transport);

    // Both offline: A renames it, B gives it a model; both add a tag and an area.
    await a.updateDevice(lamp.id, { name: 'Desk lamp', tagNames: ['Thread'] });
    const kitchen = await b.createArea('Kitchen');
    await b.updateDevice(lamp.id, { model: 'A19', areaId: kitchen });

    await b.sync.run(server.transport);
    await a.sync.run(server.transport);
    await b.sync.run(server.transport);

    expect(contents(a.store)).toEqual(contents(server.store));
    expect(contents(b.store)).toEqual(contents(server.store));
    expect(server.store.getDevice(lamp.id)).toMatchObject({ name: 'Desk lamp', model: 'A19', areaId: kitchen });
    expect(server.store.getDevice(lamp.id)!.tags.map((t) => t.name)).toEqual(['Thread']);
  });

  it('keep one device when both scan the same sticker offline', async () => {
    const onA = await a.createDevice({ name: 'Hall light', codes: [{ payload: CHIP_QR }] });
    await b.createDevice({ codes: [{ payload: CHIP_QR }, { payload: HOMEKIT, protocol: 'homekit' }], notes: 'From B' });
    await a.sync.run(server.transport);
    await b.sync.run(server.transport);
    await a.sync.run(server.transport);

    for (const store of [a.store, b.store, server.store]) {
      const devices = store.listDevices();
      expect(devices).toHaveLength(1);
      expect(devices[0]).toMatchObject({ id: onA.id, name: 'Hall light', notes: 'From B' });
      expect(devices[0]!.codes).toHaveLength(2);
    }
  });

  it('agree when one deletes a device the other edits', async () => {
    const plug = await a.createDevice({ name: 'Plug', codes: [{ payload: CHIP_QR }] });
    await a.sync.run(server.transport);
    await b.sync.run(server.transport);

    await a.deleteDevices([plug.id]);
    await b.updateDevice(plug.id, { name: 'Kitchen plug' });
    await a.sync.run(server.transport);
    await b.sync.run(server.transport);
    await a.sync.run(server.transport);

    // Deleting wins over editing: the edit is kept, in Trash.
    for (const store of [a.store, b.store, server.store]) {
      expect(store.getDevice(plug.id)).toBeNull();
      expect(store.getDevice(plug.id, { includeDeleted: true })).toMatchObject({ name: 'Kitchen plug' });
    }
  });

  it('pick up where they left off when a push fails partway', async () => {
    for (let i = 0; i < 3; i++) await a.createArea(`Room ${i}`);
    server.setDown(true);
    await expect(a.sync.run(server.transport)).rejects.toThrow('Couldn’t reach');
    expect(a.sync.pendingCount()).toBe(3);
    server.setDown(false);
    await a.sync.run(server.transport);
    expect(a.sync.pendingCount()).toBe(0);
    expect(server.store.listAreas().map((x) => x.name)).toEqual(['Room 0', 'Room 1', 'Room 2']);
  });

  it('keep a change made between push and pull, and send it next time', async () => {
    const lamp = await a.createDevice({ name: 'Lamp', codes: [{ payload: CHIP_QR }] });
    await a.sync.run(server.transport);
    // Changed on the server (the web app) and on the phone before the phone pulls.
    server.store.updateDevice(lamp.id, { model: 'Web model' });
    await a.updateDevice(lamp.id, { name: 'Phone name' });
    const pending = a.sync.pendingCount();
    expect(pending).toBe(1);
    await a.sync.run(server.transport);
    expect(a.store.getDevice(lamp.id)).toMatchObject({ name: 'Phone name', model: 'Web model' });
  });

  it('download everything again when deletions they missed were dropped, and lose what is gone', async () => {
    const tag = await a.store.createTag({ name: 'Temporary' });
    await b.sync.run(server.transport);
    // A tag made on the server, seen by B, then deleted on the server.
    const serverTag = server.store.createTag({ name: 'Server only' });
    await b.sync.run(server.transport);
    expect(b.store.listTags().map((t) => t.name)).toContain('Server only');
    server.store.deleteTag(serverTag.id);
    for (let i = 0; i < 5; i++) server.store.deleteTag(server.store.createTag({ name: `x${i}` }).id);
    server.service.capTombstones(2);

    await b.sync.run(server.transport);
    expect(b.store.listTags().map((t) => t.name)).not.toContain('Server only');
    expect(contents(b.store)).toEqual(contents(server.store));
    expect(tag.name).toBe('Temporary');
  });

  it('follow a tag the server merged into another', async () => {
    const tagged = await a.createDevice({ codes: [{ payload: CHIP_QR }], tagNames: ['Thred'] });
    await a.sync.run(server.transport);
    await b.sync.run(server.transport);
    const typo = server.store.listTags().find((t) => t.name === 'Thred')!;
    server.store.createTag({ name: 'Thread' });
    server.store.renameTag(typo.id, { name: 'Thread' });
    await a.sync.run(server.transport);
    expect(a.store.listTags().map((t) => t.name)).toEqual(['Thread']);
    expect(a.store.getDevice(tagged.id)!.tags.map((t) => t.name)).toEqual(['Thread']);
    expect(contents(a.store)).toEqual(contents(server.store));
  });

  it('put back the server’s version of a change it refused', async () => {
    const lamp = await a.createDevice({ name: 'Lamp', codes: [{ payload: CHIP_QR }] });
    await a.sync.run(server.transport);
    // The server has another device with the HomeKit code; A (not yet aware) adds it too.
    server.store.createDevice({ codes: [{ payload: HOMEKIT, protocol: 'homekit' }] });
    server.store.createDevice({ codes: [{ payload: 'X-HM://0023ISYWYTEST' }] });
    const other = server.store.listDevices().find((d) => d.codes[0]!.qrPayload === 'X-HM://0023ISYWYTEST')!;
    await a.updateDevice(lamp.id, { codes: [{ id: lamp.codes[0]!.id }, { payload: other.codes[0]!.qrPayload! }] });
    const summary = await a.sync.run(server.transport);
    expect(summary.refused).toHaveLength(1);
    expect(a.store.getDevice(lamp.id)!.codes).toHaveLength(1);
    expect(contents(a.store)).toEqual(contents(server.store));
  });
});

describe('connecting a phone that already has a vault', () => {
  it('previews, then merges both vaults into one', async () => {
    const fresh = makePhone();
    const area = await fresh.createArea('Kitchen');
    await fresh.createDevice({ name: 'Phone only', codes: [{ payload: HOMEKIT, protocol: 'homekit' }], areaId: area });
    await fresh.createDevice({ name: 'On both', codes: [{ payload: CHIP_QR }] });
    server.store.createArea({ name: 'kitchen' });
    const both = server.store.createDevice({ name: 'Server name', codes: [{ payload: CHIP_QR }] });
    server.store.createDevice({ name: 'Server only', codes: [{ payload: 'X-HM://0023ISYWYTEST' }] });

    const preview = await fresh.sync.previewMerge(fresh.store, server.transport);
    expect(preview).toEqual({ added: 1, combined: 1, refused: 0 });
    // The dry run kept nothing.
    expect(server.store.listDevices()).toHaveLength(2);

    fresh.sync.begin(fresh.store, true);
    await fresh.sync.run(server.transport);
    expect(contents(fresh.store)).toEqual(contents(server.store));
    expect(
      server.store
        .listDevices()
        .map((d) => d.name)
        .sort()
    ).toEqual(['Phone only', 'Server name', 'Server only']);
    expect(server.store.listAreas()).toHaveLength(1);
    expect(fresh.store.getDevice(both.id)).toBeTruthy();
    // A phone that already has the server's devices (synced before) isn't adding them again.
    await a.createDevice({ codes: [{ payload: '482-91-358', protocol: 'homekit' }] });
    await a.sync.run(server.transport);
    expect(await a.sync.previewMerge(a.store, server.transport)).toEqual({
      added: 0,
      combined: a.store.listDevices().length,
      refused: 0,
    });
  });

  it('previews a vault bigger than one push takes, in several dry runs', async () => {
    const fresh = makePhone();
    const area = await fresh.createArea('Garage');
    // 520 devices in one area, each tagged: over 500 changes, more than one push may carry.
    for (let i = 0; i < 520; i++) {
      const digits = String(10_000_000 + i * 104_729);
      const code = `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
      await fresh.createDevice({ codes: [{ payload: code, protocol: 'homekit' }], areaId: area, tagNames: ['Thread'] });
    }
    expect(fresh.sync.wholeVaultOps(fresh.store).length).toBeGreaterThan(500);

    // Each dry run carries the area and tag its devices name, so none is refused for them.
    expect(await fresh.sync.previewMerge(fresh.store, server.transport)).toEqual({
      added: 520,
      combined: 0,
      refused: 0,
    });
    expect(server.store.listDevices()).toHaveLength(0);
  });

  it('leaves the server’s device alone when the phone’s copy of it was in Trash', async () => {
    const fresh = makePhone();
    const lamp = await fresh.createDevice({
      name: 'Desk lamp',
      codes: [{ payload: '3497-011-2332', protocol: 'matter' }],
    });
    await fresh.deleteDevices([lamp.id]);
    const live = server.store.createDevice({ codes: [{ payload: CHIP_QR }] });

    fresh.sync.begin(fresh.store, true);
    await fresh.sync.run(server.transport);
    expect(server.store.getDevice(live.id)).toMatchObject({ name: 'Desk lamp' });
    expect(fresh.store.getDevice(live.id)).toBeTruthy();
    expect(contents(fresh.store)).toEqual(contents(server.store));
  });

  it('records nothing until a server is connected, and nothing after stopping', async () => {
    const offline = makePhone();
    await offline.createDevice({ codes: [{ payload: CHIP_QR }] });
    expect(offline.sync.pendingCount()).toBe(0);
    await a.createArea('Garage');
    expect(a.sync.pendingCount()).toBe(1);
    a.sync.stop();
    expect(a.sync.pendingCount()).toBe(0);
    await a.createArea('Loft');
    expect(a.sync.pendingCount()).toBe(0);
    expect(a.store.listAreas().map((x) => x.name)).toEqual(['Garage', 'Loft']);
  });
});

describe('a phone disconnected in the web app', () => {
  it('keeps what it changed meanwhile, and sends it once connected again to the same vault', async () => {
    const phone = makePhone();
    phone.sync.begin(phone.store, false);
    phone.sync.vaultId = 'vault-1';
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.sync.run(server.transport);

    // The key is revoked: the server can't be used, but changes still queue on the phone.
    server.setDown(true);
    await phone.updateDevice(lamp.id, { name: 'Desk lamp' });
    await expect(phone.sync.run(server.transport)).rejects.toThrow();
    expect(phone.sync.pendingCount()).toBe(1);

    // Connected again with a new key: the vault id matches, so nothing is reset.
    server.setDown(false);
    expect(phone.sync.vaultId).toBe('vault-1');
    await phone.sync.run(server.transport);
    expect(phone.sync.pendingCount()).toBe(0);
    expect(server.store.getDevice(lamp.id)?.name).toBe('Desk lamp');
  });

  it('forgets the vault id on Stop syncing', () => {
    const phone = makePhone();
    phone.sync.begin(phone.store, false);
    phone.sync.vaultId = 'vault-1';
    phone.sync.stop();
    expect(phone.sync.vaultId).toBeNull();
  });
});

describe('a pull of everything cut off partway', () => {
  it('starts over at the next sync, so what the server deleted is still dropped', async () => {
    const phone = makePhone();
    // A device the server never had, not waiting to be sent: a full pull must drop it.
    await phone.createDevice({ name: 'Gone', codes: [{ payload: HOMEKIT, protocol: 'homekit' }] });
    phone.sync.begin(phone.store, false);
    for (const [name, code] of [
      ['One', '101-48-005'],
      ['Two', '102-48-006'],
      ['Three', '103-48-007'],
    ]) {
      server.store.createDevice({ name, codes: [{ payload: code!, protocol: 'homekit' }] });
    }

    // Pages of two, and the connection drops after the first.
    let pulls = 0;
    const flaky = {
      ...server.transport,
      async pull(since: number) {
        if (++pulls === 2) throw new Error('Couldn’t reach PairBasket.');
        return server.transport.pull(since, 2);
      },
    };
    await expect(phone.sync.run(flaky)).rejects.toThrow('Couldn’t reach');
    expect(phone.sync.cursor()).toBeNull();

    await phone.sync.run(flaky);
    expect(
      phone.store
        .listDevices()
        .map((d) => d.name)
        .sort()
    ).toEqual(['One', 'Three', 'Two']);
  });
});

describe('sync guards and external-id cleanup', () => {
  it('deletes device_external_ids when removing a purged/tombstoned device', async () => {
    const sqlite = new Database(':memory:');
    const params = (p?: unknown) => (Array.isArray(p) ? p : p === undefined ? [] : [p]);
    const expo = {
      execSync: (source: string) => void sqlite.exec(source),
      runSync: (source: string, p?: unknown) => ({ changes: sqlite.prepare(source).run(...params(p)).changes }),
      getFirstSync: (source: string, p?: unknown) => sqlite.prepare(source).get(...params(p)) ?? null,
      getAllSync: (source: string, p?: unknown) => sqlite.prepare(source).all(...params(p)),
      withTransactionSync: (task: () => void) => sqlite.transaction(task)(),
    } as unknown as SQLiteDatabase;
    const phone = new LocalVault(prepareVaultDb(expo), randomBytes, (sql) => sqlite.exec(sql), memoryFiles());
    phone.sync.begin(phone.store, false);

    const d = server.store.importDevices([{ id: 'light.pantry', codes: [{ payload: CHIP_QR }], name: 'Pantry' }], {
      source: 'homeassistant',
    });
    const deviceId = server.store.listDevices()[0]!.id;
    expect(d.counts.new).toBe(1);
    await phone.sync.run(server.transport);
    const sql = toSqlDb(expo);
    expect(sql.all('SELECT * FROM device_external_ids WHERE device_id = ?', deviceId)).toHaveLength(1);

    server.store.softDelete([deviceId]);
    server.store.purge({ ids: [deviceId] });
    await phone.sync.run(server.transport);
    expect(sql.all('SELECT * FROM device_external_ids WHERE device_id = ?', deviceId)).toHaveLength(0);
  });

  it('throws if push result count does not match ops or pull loops infinitely', async () => {
    const phone = makePhone();
    phone.sync.begin(phone.store, false);
    await phone.createDevice({ codes: [{ payload: CHIP_QR }] });

    await expect(
      phone.sync.run({
        push: async () => ({ results: [] }),
        pull: server.transport.pull,
      })
    ).rejects.toThrow(/unexpected sync response/);
    expect(phone.sync.pendingCount()).toBe(1);

    phone.sync.stop();
    phone.sync.begin(phone.store, false);
    await expect(
      phone.sync.run({
        push: async () => ({ results: [] }),
        pull: async () => ({ nextSeq: 0, hasMore: false, resetRequired: true, records: [], tombstones: [] }),
      })
    ).rejects.toThrow(/sync reset/);

    await expect(
      phone.sync.run({
        push: async () => ({ results: [] }),
        pull: async () => ({ nextSeq: 0, hasMore: true, resetRequired: false, records: [], tombstones: [] }),
      })
    ).rejects.toThrow(/non-advancing sync page/);
  });
});
