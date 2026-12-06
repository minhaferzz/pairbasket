import { DEVICE_EXTERNAL_IDS_SQL, VAULT_SCHEMA_SQL, ApiClientError } from '@pairbasket/shared';
import crypto from 'node:crypto';

import Database from 'better-sqlite3';
import type { SQLiteDatabase } from 'expo-sqlite';
import { describe, expect, it } from 'vitest';

import { PHOTOS_TABLE_SQL, SYNC_TABLES_SQL, migrate, prepareVaultDb, toSqlDb } from '../src/lib/localDb';
import { LOCAL_TRASH_RETENTION_DAYS, LocalVault } from '../src/lib/localVault';
import { memoryFiles } from './harness';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';

/** The slice of expo-sqlite's synchronous API the app uses, on better-sqlite3. */
function fakeExpoDb(): SQLiteDatabase {
  const sqlite = new Database(':memory:');
  const params = (p?: unknown) => (Array.isArray(p) ? p : p === undefined ? [] : [p]);
  return {
    execSync: (source: string) => void sqlite.exec(source),
    runSync: (source: string, p?: unknown) => {
      const r = sqlite.prepare(source).run(...params(p));
      return { changes: r.changes, lastInsertRowId: Number(r.lastInsertRowid) };
    },
    getFirstSync: (source: string, p?: unknown) => sqlite.prepare(source).get(...params(p)) ?? null,
    getAllSync: (source: string, p?: unknown) => sqlite.prepare(source).all(...params(p)),
    withTransactionSync: (task: () => void) => sqlite.transaction(task)(),
  } as unknown as SQLiteDatabase;
}

const randomBytes = (n: number) => new Uint8Array(crypto.randomBytes(n));

describe('localDb', () => {
  it('migrates once, records the version and seeds the default categories', () => {
    const db = fakeExpoDb();
    const sql = prepareVaultDb(db);
    expect(db.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version).toBe(5);
    // Version 4: a device's ids in other systems.
    const external = sql.all<{ name: string }>('PRAGMA table_info(device_external_ids)').map((c) => c.name);
    expect(external).toEqual(['device_id', 'source', 'external_id']);
    expect(sql.get<{ n: number }>('SELECT COUNT(*) AS n FROM categories')?.n).toBe(9);
    // Opening again changes nothing.
    migrate(db);
    prepareVaultDb(db);
    expect(sql.get<{ n: number }>('SELECT COUNT(*) AS n FROM categories')?.n).toBe(9);
  });

  it('v5 deletes orphaned device_external_ids rows left behind with foreign keys off', () => {
    const db = fakeExpoDb();
    db.execSync(VAULT_SCHEMA_SQL);
    db.execSync(SYNC_TABLES_SQL);
    db.execSync(PHOTOS_TABLE_SQL);
    db.execSync(DEVICE_EXTERNAL_IDS_SQL);
    db.execSync('PRAGMA user_version = 4');
    db.execSync(`
      PRAGMA foreign_keys = OFF;
      INSERT INTO devices (id, name, created_at, updated_at) VALUES ('live', 'Lamp', '2026-01-01', '2026-01-01');
      INSERT INTO device_external_ids (device_id, source, external_id) VALUES
        ('live', 'homeassistant', 'light.live'),
        ('gone', 'homeassistant', 'light.gone');
      PRAGMA foreign_keys = ON;
    `);
    migrate(db);
    expect(db.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version).toBe(5);
    expect(db.getAllSync<{ device_id: string }>('SELECT device_id FROM device_external_ids')).toEqual([
      { device_id: 'live' },
    ]);
  });

  it('recovers when a commit fails: the commit’s error is thrown, the work undone, and the next transaction is fine', () => {
    const real = fakeExpoDb();
    let failCommit = true;
    const executed: string[] = [];
    const db = {
      ...real,
      execSync: (source: string) => {
        executed.push(source);
        if (source === 'COMMIT' && failCommit) {
          failCommit = false;
          throw new Error('database is locked');
        }
        real.execSync(source);
      },
      runSync: real.runSync,
      getFirstSync: real.getFirstSync,
      getAllSync: real.getAllSync,
    } as unknown as SQLiteDatabase;
    const sql = toSqlDb(db);
    sql.run('CREATE TABLE t (v TEXT)');

    expect(() => sql.transaction(() => sql.run("INSERT INTO t VALUES ('lost')"))).toThrow('database is locked');
    expect(executed.slice(-2)).toEqual(['COMMIT', 'ROLLBACK']);
    expect(sql.get<{ n: number }>('SELECT COUNT(*) AS n FROM t')?.n).toBe(0);

    // The next transaction starts at the top again (BEGIN, not a savepoint) and commits.
    sql.transaction(() => sql.run("INSERT INTO t VALUES ('kept')"));
    expect(executed.slice(-2)).toEqual(['BEGIN', 'COMMIT']);
    expect(sql.all<{ v: string }>('SELECT v FROM t').map((r) => r.v)).toEqual(['kept']);
  });

  it('nests transactions: an inner failure rolls back only the inner part', () => {
    const db = fakeExpoDb();
    const sql = toSqlDb(db);
    db.execSync('CREATE TABLE t (v TEXT)');
    sql.transaction(() => {
      sql.run("INSERT INTO t VALUES ('outer')");
      expect(() =>
        sql.transaction(() => {
          sql.run("INSERT INTO t VALUES ('inner')");
          throw new Error('inner fails');
        })
      ).toThrow('inner fails');
    });
    expect(sql.all<{ v: string }>('SELECT v FROM t').map((r) => r.v)).toEqual(['outer']);

    expect(() =>
      sql.transaction(() => {
        sql.run("INSERT INTO t VALUES ('gone')");
        throw new Error('outer fails');
      })
    ).toThrow('outer fails');
    expect(sql.all<{ v: string }>('SELECT v FROM t').map((r) => r.v)).toEqual(['outer']);
    // Still usable afterwards: no transaction left open.
    sql.transaction(() => sql.run("INSERT INTO t VALUES ('after')"));
    expect(sql.all('SELECT v FROM t')).toHaveLength(2);
  });
});

describe('LocalVault', () => {
  const open = () => {
    const db = fakeExpoDb();
    return new LocalVault(prepareVaultDb(db), randomBytes, (sql) => db.execSync(sql), memoryFiles());
  };

  it('saves, edits and shows devices with no server', async () => {
    const vault = open();
    const areaId = await vault.createArea('Kitchen');
    const device = await vault.createDevice({ name: 'Lamp', codes: [{ payload: CHIP_QR }], areaId });
    await vault.updateDevice(device.id, { categoryId: 'cat_lighting' });
    const snap = vault.snapshot();
    expect(snap.devices).toHaveLength(1);
    expect(snap.devices[0]).toMatchObject({ name: 'Lamp', areaId, categoryId: 'cat_lighting' });
    expect(snap.areas.map((a) => a.name)).toEqual(['Kitchen']);
    expect(snap.categories).toHaveLength(9);
  });

  it('refuses with the same error the server would send', async () => {
    const vault = open();
    const first = await vault.createDevice({ codes: [{ payload: CHIP_QR }] });
    const err = await vault.createDevice({ codes: [{ payload: CHIP_QR }] }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ status: 409, code: 'DUPLICATE_PAYLOAD', details: { existingDeviceId: first.id } });
  });

  it('keeps Trash on the phone, with restore conflicts and expiry', async () => {
    const vault = open();
    const a = await vault.createDevice({ codes: [{ payload: CHIP_QR }] });
    expect(await vault.deleteDevices([a.id])).toBe(1);
    const { items, retentionDays } = await vault.listTrash();
    expect(retentionDays).toBe(LOCAL_TRASH_RETENTION_DAYS);
    expect(Date.parse(items[0]!.purgeAt) - Date.parse(items[0]!.deletedAt)).toBe(retentionDays * 86_400_000);

    const b = await vault.createDevice({ codes: [{ payload: CHIP_QR }] });
    const err = await vault.restoreDevice(a.id).catch((e) => e);
    expect(err).toMatchObject({ code: 'DUPLICATE_PAYLOAD', details: { existingDeviceId: b.id } });

    expect(vault.purgeExpired(Date.now())).toBe(0);
    expect(vault.purgeExpired(Date.now() + (retentionDays + 1) * 86_400_000)).toBe(1);
    expect((await vault.listTrash()).items).toHaveLength(0);
  });

  it('renames and deletes list items, merging tags', async () => {
    const vault = open();
    const d = await vault.createDevice({ codes: [{ payload: CHIP_QR }], tagNames: ['Thred', 'Thread'] });
    const thred = d.tags.find((t) => t.name === 'Thred')!;
    expect(await vault.renameListItem('tags', thred.id, 'thread')).toEqual({ name: 'Thread', merged: true });
    await vault.deleteListItem('categories', 'cat_other');
    const snap = vault.snapshot();
    expect(snap.tags.map((t) => t.name)).toEqual(['Thread']);
    expect(snap.categories.some((c) => c.id === 'cat_other')).toBe(false);
  });

  it('exports and imports its own backup', async () => {
    const vault = open();
    await vault.createDevice({ name: 'Lamp', codes: [{ payload: CHIP_QR }] });
    const backup = vault.exportFile('json', 'test', '2026-12-02');
    expect(backup).toMatchObject({ filename: 'pairbasket-export-2026-12-02.json', mimeType: 'application/json' });
    const other = open();
    expect(await other.importBundle(JSON.parse(backup.text), { dryRun: false, strategy: 'skip' })).toMatchObject({
      added: 1,
    });
    expect(other.snapshot().devices[0]!.name).toBe('Lamp');

    const csv = vault.exportFile('csv', 'test', '2026-12-02');
    expect(csv.filename).toBe('pairbasket-codes-2026-12-02.csv');
    expect(csv.text.split('\r\n')[1]).toContain('Lamp,');
  });

  it('says plainly when a file isn’t a backup', async () => {
    const err = await open()
      .importBundle({ hello: 'world' }, { dryRun: true, strategy: 'skip' })
      .catch((e) => e);
    expect(err.message).toBe('That file isn’t a PairBasket backup. Choose a .json file made by Download a copy.');
  });

  it('omits undefined keys from synced fields in updateDevice and bulkUpdate', async () => {
    const db = fakeExpoDb();
    const sql = prepareVaultDb(db);
    const vault = new LocalVault(sql, randomBytes, (s) => db.execSync(s), memoryFiles());
    const d = await vault.createDevice({ name: 'Lamp', notes: 'keep me', codes: [{ payload: CHIP_QR }] });
    vault.sync.begin(vault.store, false);

    await vault.updateDevice(d.id, { name: 'Desk lamp', notes: undefined });
    await vault.bulkUpdate([d.id], { areaId: undefined, status: 'storage' });

    const ops = sql
      .all<{ body: string }>('SELECT body FROM pending_ops ORDER BY seq')
      .map((r) => JSON.parse(r.body) as { fields: Record<string, unknown> });
    expect(ops).toHaveLength(2);
    expect(Object.keys(ops[0]!.fields)).toEqual(['name']);
    expect(Object.keys(ops[1]!.fields)).toEqual(['status']);
    expect(vault.store.getDevice(d.id)?.notes).toBe('keep me');
  });
});
