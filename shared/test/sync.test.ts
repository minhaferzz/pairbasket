import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  SyncService,
  CURRENT_VAULT_SCHEMA_SQL,
  VaultStore,
  addSyncSchema,
  betterSqliteDb,
  parsePairingInput,
  seedDefaultCategories,
  uuidv7,
  type SqlDb,
  type SyncOp,
} from '../src/index.js';
import { computeVerhoeff } from '../src/matter/verhoeff.js';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';

function openSyncedDb() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(CURRENT_VAULT_SCHEMA_SQL);
  const db = betterSqliteDb(sqlite);
  seedDefaultCategories(db);
  sqlite.transaction(() => addSyncSchema(db, (s) => sqlite.exec(s)))();
  return { sqlite, db };
}

function matterCodes(count: number): string[] {
  const codes: string[] = [];
  for (let n = 2000; codes.length < count; n++) {
    const digits = `1${String(n).padStart(9, '0')}`.slice(0, 10);
    const code = digits + computeVerhoeff(digits);
    try {
      parsePairingInput(code, 'matter');
      codes.push(code);
    } catch {
      // not a valid passcode
    }
  }
  return codes;
}
const [M1, M2, M3] = matterCodes(3);
const code = (manual: string) => {
  const p = parsePairingInput(manual, 'matter');
  return { protocol: p.protocol, qrPayload: p.qrPayload, manualCode: p.manualCode };
};

const newId = () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n)));

let sqlite: Database.Database;
let db: SqlDb;
let store: VaultStore;
let sync: SyncService;
let opCount = 0;
const op = <T extends Omit<SyncOp, 'opId'>>(o: T) => ({ ...o, opId: `op-${++opCount}` }) as SyncOp;
const push = (ops: SyncOp[], clientId = 'phone-a', dryRun = false) => sync.push({ clientId, ops }, { dryRun }).results;
const seqOf = (table: string, id: string) =>
  (sqlite.prepare(`SELECT seq FROM ${table} WHERE id = ?`).get(id) as { seq: number }).seq;

beforeEach(() => {
  ({ sqlite, db } = openSyncedDb());
  store = new VaultStore(db, { newId });
  sync = new SyncService(store, db);
});

describe('seq and tombstones', () => {
  it('numbers existing rows when sync is added, and every write after', () => {
    const before = openSyncedDb();
    // The default categories existed before sync was added, so they were numbered then.
    expect(new SyncService(new VaultStore(before.db, { newId }), before.db).currentSeq()).toBe(9);

    const device = store.createDevice({ codes: [{ payload: M1! }] });
    const first = seqOf('devices', device.id);
    expect(first).toBeGreaterThan(9);
    store.updateDevice(device.id, { name: 'Lamp' });
    expect(seqOf('devices', device.id)).toBeGreaterThan(first);
  });

  it('gives a device a new seq when its codes or tags change, and a renamed tag one of its own', () => {
    const device = store.createDevice({ codes: [{ payload: M1! }], tagNames: ['Thread'] });
    let seq = seqOf('devices', device.id);
    store.addCode(device.id, { payload: M2! });
    expect(seqOf('devices', device.id)).toBeGreaterThan(seq);
    seq = seqOf('devices', device.id);
    // Codes and tags go straight to their tables here, as other code paths might.
    sqlite.prepare('DELETE FROM device_tags WHERE device_id = ?').run(device.id);
    expect(seqOf('devices', device.id)).toBeGreaterThan(seq);

    const tag = store.createTag({ name: 'Wi-Fi' });
    store.updateDevice(device.id, { tagNames: ['Wi-Fi'] });
    seq = seqOf('devices', device.id);
    store.renameTag(tag.id, { name: 'WiFi' });
    // The tag record carries the new name. (Its devices are touched too, for clients still on
    // ?updatedSince=, so sync sends them again unchanged: harmless.)
    expect(seqOf('tags', tag.id)).toBeGreaterThan(seq);
  });

  it('bumps devices cleared by a deleted area through the foreign key alone', () => {
    const area = store.createArea({ name: 'Kitchen' });
    const device = store.createDevice({ codes: [{ payload: M1! }], areaId: area.id });
    const seq = seqOf('devices', device.id);
    // No store code: only ON DELETE SET NULL touches the device.
    sqlite.prepare('DELETE FROM areas WHERE id = ?').run(area.id);
    expect(seqOf('devices', device.id)).toBeGreaterThan(seq);
  });

  it('leaves a tombstone for a purged device or a deleted list item, and clears it if the id comes back', () => {
    const device = store.createDevice({ codes: [{ payload: M1! }] });
    store.softDelete([device.id]);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM sync_tombstones').get()).toEqual({ n: 0 });
    store.purge({ ids: [device.id] });
    const area = store.createArea({ name: 'Hall' });
    store.deleteArea(area.id);
    const stones = sqlite.prepare('SELECT kind, id FROM sync_tombstones ORDER BY seq').all();
    expect(stones).toEqual([
      { kind: 'device', id: device.id },
      { kind: 'area', id: area.id },
    ]);
    store.createArea({ name: 'Hall' }, { id: area.id });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM sync_tombstones WHERE kind = 'area'").get()).toEqual({ n: 0 });
  });
});

describe('pull', () => {
  it('pages through every change once, in order', () => {
    const since = sync.currentSeq();
    for (const m of [M1, M2, M3]) store.createDevice({ codes: [{ payload: m! }] });
    store.createArea({ name: 'Kitchen' });
    const gone = store.createTag({ name: 'Old' });
    store.deleteTag(gone.id);

    const seen: string[] = [];
    let cursor = since;
    let pages = 0;
    for (;;) {
      const page = sync.pull(cursor, 2);
      pages++;
      seen.push(...page.records.map((r) => `${r.kind}:${r.id}`), ...page.tombstones.map((t) => `x${t.kind}:${t.id}`));
      expect(page.nextSeq).toBeGreaterThanOrEqual(cursor);
      cursor = page.nextSeq;
      if (!page.hasMore) break;
    }
    expect(pages).toBeGreaterThan(2);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.filter((s) => s.startsWith('device:'))).toHaveLength(3);
    expect(seen).toContain(`xtag:${gone.id}`);
    // Nothing new: an empty page that keeps the cursor.
    expect(sync.pull(cursor)).toMatchObject({ records: [], tombstones: [], nextSeq: cursor, hasMore: false });
  });

  it('sends devices whole: codes, tag ids and Trash', () => {
    const device = store.createDevice({ codes: [{ payload: CHIP_QR }], tagNames: ['Thread'] });
    store.softDelete([device.id]);
    const record = sync.pull(0).records.find((r) => r.id === device.id);
    expect(record).toMatchObject({
      kind: 'device',
      codes: [{ protocol: 'matter', qrPayload: CHIP_QR }],
      tagIds: [store.listTags()[0]!.id],
    });
    expect(record && 'deletedAt' in record && record.deletedAt).toBeTruthy();
  });

  it('asks a client behind dropped tombstones to start over', () => {
    for (const name of ['a', 'b', 'c']) store.deleteTag(store.createTag({ name }).id);
    const oldCursor = 10;
    expect(sync.capTombstones(1)).toBe(2);
    expect(sync.pull(oldCursor)).toMatchObject({ resetRequired: true });
    // Starting over (0) works, and so does a cursor past the dropped ones.
    expect(sync.pull(0).resetRequired).toBe(false);
    expect(sync.pull(sync.currentSeq()).resetRequired).toBe(false);
  });
});

describe('push', () => {
  it('creates records with the ids the phone made', () => {
    const areaId = newId();
    const tagId = newId();
    const deviceId = newId();
    const results = push([
      op({ kind: 'area', op: 'upsert', id: areaId, fields: { name: 'Kitchen' } }),
      op({ kind: 'tag', op: 'upsert', id: tagId, fields: { name: 'Thread' } }),
      op({
        kind: 'device',
        op: 'upsert',
        id: deviceId,
        fields: { name: 'Lamp', codes: [code(M1!)], areaId, tagIds: [tagId] },
      }),
    ]);
    expect(results.map((r) => [r.status, r.id])).toEqual([
      ['applied', areaId],
      ['applied', tagId],
      ['applied', deviceId],
    ]);
    // A new device says so; an edit to one the server has doesn't.
    expect(results[2]!.created).toBe(true);
    expect(
      push([op({ kind: 'device', op: 'upsert', id: deviceId, fields: { notes: 'Again' } })])[0]!.created
    ).toBeUndefined();
    expect(store.getDevice(deviceId)).toMatchObject({ name: 'Lamp', areaId, tags: [{ id: tagId, name: 'Thread' }] });
  });

  it('folds the same sticker saved on two phones into one device', () => {
    const first = newId();
    push([op({ kind: 'device', op: 'upsert', id: first, fields: { name: 'Lamp', codes: [code(M1!)] } })], 'phone-a');
    const second = newId();
    const [result] = push(
      [
        op({
          kind: 'device',
          op: 'upsert',
          id: second,
          fields: { codes: [code(M1!), code(M2!)], model: 'A19', notes: 'Hall' },
        }),
      ],
      'phone-b'
    );
    expect(result).toMatchObject({ status: 'merged', id: first });
    expect(store.listDevices()).toHaveLength(1);
    expect(store.getDevice(first)).toMatchObject({ name: 'Lamp', model: 'A19', notes: 'Hall' });
    expect(store.getDevice(first)!.codes).toHaveLength(2);
  });

  it('never trashes the device another one was folded into', () => {
    const live = store.createDevice({ name: 'Live on the server', codes: [{ payload: CHIP_QR }] });
    const phoneId = newId();
    // A phone's device in its Trash, sent on connecting: created, then deleted.
    const results = push([
      op({ kind: 'device', op: 'upsert', id: phoneId, fields: { codes: [code('3497-011-2332')] } }),
      op({ kind: 'device', op: 'delete', id: phoneId }),
    ]);
    expect(results.map((r) => [r.status, r.id])).toEqual([
      ['merged', live.id],
      ['gone', phoneId],
    ]);
    expect(store.getDevice(live.id)).toBeTruthy();
  });

  it('folds a typed code into the device that has the same code from its QR sticker', () => {
    const saved = store.createDevice({ codes: [{ payload: CHIP_QR }] });
    const typed = { protocol: 'matter' as const, qrPayload: null, manualCode: '3497-011-2332' };
    const [result] = push([
      op({ kind: 'device', op: 'upsert', id: newId(), fields: { name: 'Desk lamp', codes: [typed] } }),
    ]);
    expect(result).toMatchObject({ status: 'merged', id: saved.id });
    expect(store.getDevice(saved.id)).toMatchObject({ name: 'Desk lamp', codes: [{ qrPayload: CHIP_QR }] });

    // The other way round: an edit that sends the QR text for a code saved typed upgrades it.
    const plain = store.createDevice({ codes: [{ payload: M1! }] });
    push([op({ kind: 'device', op: 'upsert', id: plain.id, fields: { codes: [code(M1!)] } })]);
    expect(store.getDevice(plain.id)!.codes).toHaveLength(1);
  });

  it('matches areas and tags by name, and later ops in the push use the existing id', () => {
    const kitchen = store.createArea({ name: 'Kitchen' });
    const phoneArea = newId();
    const deviceId = newId();
    const [area, device] = push([
      op({ kind: 'area', op: 'upsert', id: phoneArea, fields: { name: 'kitchen' } }),
      op({ kind: 'device', op: 'upsert', id: deviceId, fields: { codes: [code(M1!)], areaId: phoneArea } }),
    ]);
    expect(area).toMatchObject({ status: 'merged', id: kitchen.id });
    expect(device!.status).toBe('applied');
    expect(store.getDevice(deviceId)!.areaId).toBe(kitchen.id);
    expect(store.listAreas()).toHaveLength(1);
  });

  it('keeps changes to different fields from two phones, and the later one for the same field', () => {
    const id = newId();
    push([op({ kind: 'device', op: 'upsert', id, fields: { codes: [code(M1!)] } })]);
    push([op({ kind: 'device', op: 'upsert', id, fields: { name: 'From A', notes: 'A' } })], 'phone-a');
    push([op({ kind: 'device', op: 'upsert', id, fields: { model: 'From B', notes: 'B' } })], 'phone-b');
    expect(store.getDevice(id)).toMatchObject({ name: 'From A', model: 'From B', notes: 'B' });
  });

  it('applies an edit to a device in Trash and leaves it there', () => {
    const device = store.createDevice({ codes: [{ payload: M1! }] });
    store.softDelete([device.id]);
    expect(push([op({ kind: 'device', op: 'upsert', id: device.id, fields: { name: 'Edited' } })])[0]!.status).toBe(
      'applied'
    );
    const after = store.getDevice(device.id, { includeDeleted: true })!;
    expect(after).toMatchObject({ name: 'Edited' });
    expect(after.deletedAt).toBeTruthy();
  });

  it('says gone for anything done to a purged record', () => {
    const device = store.createDevice({ codes: [{ payload: M1! }] });
    store.softDelete([device.id]);
    store.purge({ ids: [device.id] });
    const results = push([
      op({ kind: 'device', op: 'upsert', id: device.id, fields: { name: 'Too late' } }),
      op({ kind: 'device', op: 'delete', id: device.id }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['gone', 'gone']);
    expect(store.getDevice(device.id, { includeDeleted: true })).toBeNull();
  });

  it('refuses invalid ops with the reason, and carries on with the rest', () => {
    const results = push([
      op({
        kind: 'device',
        op: 'upsert',
        id: newId(),
        fields: { codes: [{ protocol: 'matter', qrPayload: null, manualCode: '12345' }] },
      }),
      op({ kind: 'device', op: 'upsert', id: newId(), fields: { name: 'No code' } }),
      op({ kind: 'device', op: 'upsert', id: newId(), fields: { codes: [code(M1!)] } }),
    ]);
    expect(results.map((r) => [r.status, r.code])).toEqual([
      ['invalid', 'INVALID_PAIRING_CODE'],
      ['invalid', 'INVALID_PAIRING_CODE'],
      ['applied', undefined],
    ]);
  });

  it('answers a retried op with its first result instead of applying it twice', () => {
    const id = newId();
    const create = op({ kind: 'device', op: 'upsert', id, fields: { name: 'One', codes: [code(M1!)] } });
    const first = push([create]);
    store.updateDevice(id, { name: 'Changed since' });
    expect(push([create])).toEqual(first);
    expect(store.getDevice(id)!.name).toBe('Changed since');
    // Another client may use the same op id.
    expect(push([op({ kind: 'tag', op: 'upsert', id: newId(), fields: { name: 'x' } })], 'phone-b')[0]!.status).toBe(
      'applied'
    );
  });

  it('previews without keeping anything', () => {
    const seq = sync.currentSeq();
    const results = push(
      [op({ kind: 'device', op: 'upsert', id: newId(), fields: { codes: [code(M1!)] } })],
      'phone-a',
      true
    );
    expect(results[0]!.status).toBe('applied');
    expect(store.listDevices()).toHaveLength(0);
    expect(sync.currentSeq()).toBe(seq);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM sync_ops').get()).toEqual({ n: 0 });
  });

  it('restores, refuses a restore that would duplicate a code, and merges devices', () => {
    const a = store.createDevice({ codes: [{ payload: M1! }] });
    store.softDelete([a.id]);
    const b = store.createDevice({ codes: [{ payload: M1! }] });
    const [restore] = push([op({ kind: 'device', op: 'restore', id: a.id })]);
    expect(restore).toMatchObject({
      status: 'invalid',
      code: 'DUPLICATE_PAYLOAD',
      details: { existingDeviceId: b.id },
    });

    const c = store.createDevice({ codes: [{ payload: M2! }] });
    const [merge] = push([op({ kind: 'device', op: 'merge', id: b.id, sourceIds: [c.id] })]);
    expect(merge!.status).toBe('applied');
    expect(store.getDevice(b.id)!.codes).toHaveLength(2);
  });

  it('merges tags when one is renamed onto the other', () => {
    const thread = store.createTag({ name: 'Thread' });
    const typo = store.createTag({ name: 'Thred' });
    const [result] = push([op({ kind: 'tag', op: 'upsert', id: typo.id, fields: { name: 'thread' } })]);
    expect(result).toMatchObject({ status: 'merged', id: thread.id });
  });

  it('purges only from Trash, and reports what went for the photo files', () => {
    const live = store.createDevice({ codes: [{ payload: M1! }] });
    const trashed = store.createDevice({ codes: [{ payload: M2! }] });
    store.setPhotoPath(trashed.id, 'sticker', 'sticker.jpg');
    store.softDelete([trashed.id]);
    const outcome = sync.push({
      clientId: 'phone-a',
      ops: [op({ kind: 'device', op: 'purge', id: live.id }), op({ kind: 'device', op: 'purge', id: trashed.id })],
    });
    expect(outcome.results.map((r) => r.status)).toEqual(['invalid', 'applied']);
    expect(outcome.purged).toEqual([{ id: trashed.id, sticker: 'sticker.jpg', device: null }]);
  });
});

describe('external ids in sync', () => {
  it('travel with a device’s record, and a change to them is pulled again', () => {
    const device = store.createDevice({ codes: [{ payload: M1! }] });
    store.updateDevice(device.id, { external: [{ source: 'homeassistant', id: 'a'.repeat(32) }] });
    const before = sync.currentSeq();
    store.updateDevice(device.id, { external: [{ source: 'hubitat', id: '42' }] });
    const { records } = sync.pull(before);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: device.id,
      external: [
        { source: 'homeassistant', id: 'a'.repeat(32) },
        { source: 'hubitat', id: '42' },
      ],
    });
  });

  it('are set and forgotten by a push, leaving out one another device has', () => {
    const taken = store.createDevice({ codes: [{ payload: M1! }] });
    store.updateDevice(taken.id, { external: [{ source: 'hubitat', id: '42' }] });
    const device = store.createDevice({ name: 'Lamp', codes: [{ payload: M2! }] });
    store.updateDevice(device.id, { external: [{ source: 'my-sheet', id: 'lamp' }] });

    const [result] = push([
      op({
        kind: 'device',
        op: 'upsert',
        id: device.id,
        fields: {
          name: 'Desk lamp',
          external: [
            { source: 'my-sheet', id: null },
            { source: 'homeassistant', id: 'b'.repeat(32) },
            { source: 'hubitat', id: '42' },
          ],
        },
      }),
    ]);
    expect(result).toMatchObject({ status: 'applied' });
    // The rest of the edit still goes in.
    expect(store.getDevice(device.id)).toMatchObject({
      name: 'Desk lamp',
      external: [{ source: 'homeassistant', id: 'b'.repeat(32) }],
    });
    expect(store.getDevice(taken.id)!.external).toEqual([{ source: 'hubitat', id: '42' }]);
  });

  it('come with a new device pushed, and join the saved device it’s folded into', () => {
    const id = newId();
    push([
      op({
        kind: 'device',
        op: 'upsert',
        id,
        fields: { codes: [code(M1!)], external: [{ source: 'hubitat', id: '42' }] },
      }),
    ]);
    expect(store.getDevice(id)!.external).toEqual([{ source: 'hubitat', id: '42' }]);

    // Another phone saved the same sticker, with its own ids.
    const [folded] = push(
      [
        op({
          kind: 'device',
          op: 'upsert',
          id: newId(),
          fields: {
            codes: [code(M1!)],
            external: [
              { source: 'hubitat', id: '7' },
              { source: 'homeassistant', id: 'c'.repeat(32) },
            ],
          },
        }),
      ],
      'phone-b'
    );
    expect(folded).toMatchObject({ status: 'merged', id });
    expect(store.getDevice(id)!.external).toEqual([
      { source: 'homeassistant', id: 'c'.repeat(32) },
      { source: 'hubitat', id: '42' },
    ]);
  });

  it('does not delete pre-existing server lists when an offline-created duplicate is deleted before push', () => {
    const { db } = openSyncedDb();
    const store = new VaultStore(db, { newId });
    const sync = new SyncService(store, db);

    const serverArea = store.createArea({ name: 'Kitchen' });
    const serverCat = store.createCategory({ name: 'SmartSensors' });
    const serverTag = store.createTag({ name: 'Matter' });
    const serverDevice = store.createDevice({
      name: 'Server Lamp',
      areaId: serverArea.id,
      categoryId: serverCat.id,
      tagNames: ['Matter'],
      codes: [{ payload: M1! }],
    });

    const { results } = sync.push(
      {
        clientId: 'phone-a',
        ops: [
          { opId: 'op-1', kind: 'area', op: 'upsert', id: 'local-area', fields: { name: 'Kitchen' } },
          { opId: 'op-2', kind: 'area', op: 'delete', id: 'local-area' },
          { opId: 'op-3', kind: 'category', op: 'upsert', id: 'local-cat', fields: { name: 'SmartSensors' } },
          { opId: 'op-4', kind: 'category', op: 'delete', id: 'local-cat' },
          { opId: 'op-5', kind: 'tag', op: 'upsert', id: 'local-tag', fields: { name: 'Matter' } },
          { opId: 'op-6', kind: 'tag', op: 'delete', id: 'local-tag' },
        ],
      },
      {}
    );

    expect(results).toEqual([
      { opId: 'op-1', status: 'merged', id: serverArea.id },
      { opId: 'op-2', status: 'gone', id: 'local-area' },
      { opId: 'op-3', status: 'merged', id: serverCat.id },
      { opId: 'op-4', status: 'gone', id: 'local-cat' },
      { opId: 'op-5', status: 'merged', id: serverTag.id },
      { opId: 'op-6', status: 'gone', id: 'local-tag' },
    ]);
    expect(store.listAreas().some((a) => a.id === serverArea.id)).toBe(true);
    expect(store.listCategories().some((c) => c.id === serverCat.id)).toBe(true);
    expect(store.listTags().some((t) => t.id === serverTag.id)).toBe(true);
    expect(store.getDevice(serverDevice.id)!.areaId).toBe(serverArea.id);
  });

  it('merges follow-up upserts on a newly-merged device instead of wiping server codes, and resolves chained merges', () => {
    const { db } = openSyncedDb();
    const store = new VaultStore(db, { newId });
    const sync = new SyncService(store, db);

    const serverDevice = store.createDevice({
      name: 'Living Room Lamp',
      codes: [{ payload: M1! }, { payload: '482-91-357', protocol: 'homekit' }],
    });
    const tagB = store.createTag({ name: 'Beta' });
    const tagC = store.createTag({ name: 'Gamma' });

    const hk = parsePairingInput('482-91-357', 'homekit');
    const { results } = sync.push(
      {
        clientId: 'phone-a',
        ops: [
          {
            opId: 'op-tag-1',
            kind: 'tag',
            op: 'upsert',
            id: 'local-tag',
            fields: { name: 'Beta' },
          },
          {
            opId: 'op-tag-2',
            kind: 'tag',
            op: 'upsert',
            id: 'local-tag',
            fields: { name: 'Gamma' },
          },
          {
            opId: 'op-dev-1',
            kind: 'device',
            op: 'upsert',
            id: 'local-dev',
            fields: { name: 'Phone Lamp', codes: [code(M1!)], tagIds: ['local-tag'] },
          },
          {
            opId: 'op-dev-2',
            kind: 'device',
            op: 'upsert',
            id: 'local-dev',
            fields: { name: 'Edited Phone Lamp', codes: [code(M1!), code(M2!)] },
          },
        ],
      },
      {}
    );

    expect(results).toEqual([
      { opId: 'op-tag-1', status: 'merged', id: tagB.id },
      { opId: 'op-tag-2', status: 'merged', id: tagC.id },
      { opId: 'op-dev-1', status: 'merged', id: serverDevice.id },
      { opId: 'op-dev-2', status: 'merged', id: serverDevice.id },
    ]);

    const updated = store.getDevice(serverDevice.id)!;
    expect(updated.name).toBe('Living Room Lamp');
    expect(updated.codes.map((c) => c.manualCode)).toEqual([
      parsePairingInput(M1!, 'matter').manualCode,
      hk.manualCode,
      parsePairingInput(M2!, 'matter').manualCode,
    ]);
    expect(updated.tags.map((t) => t.name)).toEqual(['Gamma']);
  });

  it('never calls copyPhoto during a dryRun push with a merge op', () => {
    const { db } = openSyncedDb();
    const store = new VaultStore(db, { newId });
    const sync = new SyncService(store, db);

    const a = store.createDevice({ codes: [{ payload: M1! }] });
    const b = store.createDevice({ codes: [{ payload: M2! }] });
    store.setPhotoPath(b.id, 'sticker', 'sticker-b.jpg');

    let copied = 0;
    const outcome = sync.push(
      {
        clientId: 'phone-a',
        ops: [{ opId: 'm1', kind: 'device', op: 'merge', id: a.id, sourceIds: [b.id] }],
      },
      {
        dryRun: true,
        copyPhoto: () => {
          copied++;
          return 'copied.jpg';
        },
      }
    );

    expect(outcome.results).toEqual([{ opId: 'm1', status: 'applied', id: a.id }]);
    expect(copied).toBe(0);
    expect(store.getDevice(a.id)!.codes).toHaveLength(1);
  });
});
