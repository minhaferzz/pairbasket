import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Connection } from '../src/lib/api';
import type { LocalVault } from '../src/lib/localVault';
import { openVault } from '../src/lib/openVault';
import { KeyRevokedError, ServerSession } from '../src/lib/serverSession';
import { SyncController } from '../src/lib/syncController';
import { createVaultActions } from '../src/lib/vaultActions';
import { MAIN_KEY, SERVER_URL, makePhone, makeServer, serverApi } from './harness';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const OTHER_CODE = '1003-040-6858';
const HOMEKIT = '482-91-357';
const AWAY_URL = 'http://tower.tail1234.ts.net:8484';

/**
 * A phone as the app wires it (src/vault.tsx): its vault, the server session, sync and the
 * actions, with the saved connection kept in memory.
 */
function phoneApp(phone: LocalVault, net: ReturnType<typeof serverApi>, saved: Connection | null = null) {
  const storage = { saved };
  const session = new ServerSession(
    {
      findServer: net.findServer,
      createApi: net.createApi,
      saveConnection: async (c) => void (storage.saved = c),
      clearConnection: async () => void (storage.saved = null),
      phoneName: 'Test phone',
    },
    saved
  );
  const sync = new SyncController({
    local: phone,
    session,
    photoTransport: () => server.photos,
    onVaultChanged: () => {},
    delayMs: 2000,
  });
  const actions = createVaultActions({
    local: phone,
    session,
    sync,
    refresh: () => {},
    lookupNames: async () => null,
    phoneLookup: () => false,
    downloadAndShare: async () => {},
    shareText: async () => {},
    appVersion: 'test',
  });
  return { session, sync, actions, storage };
}

let server: ReturnType<typeof makeServer>;
let net: ReturnType<typeof serverApi>;

beforeEach(() => {
  server = makeServer();
  net = serverApi(server);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('connecting a phone', () => {
  it('trades the QR’s pairing code for a key of its own, previews the merge, then sends its devices', async () => {
    const phone = makePhone();
    await phone.createDevice({ name: 'Lamp', codes: [{ payload: CHIP_QR }] });
    const app = phoneApp(phone, net);

    const plan = await app.actions.prepareConnect(net.pairingCode());
    expect(plan.connection.apiKey).toMatch(/^pbd\./);
    expect(plan.merge).toEqual({ added: 1, combined: 0, refused: 0 });
    expect(plan.again).toBe(false);
    // The preview sent nothing.
    expect(server.store.listDevices()).toHaveLength(0);

    await app.actions.connect(plan);
    expect(server.store.listDevices().map((d) => d.name)).toEqual(['Lamp']);
    expect(app.storage.saved?.apiKey).toBe(plan.connection.apiKey);
    expect(app.session.state).toMatchObject({ online: true, revoked: false });
    expect(app.sync.status.lastSyncError).toBeNull();
    expect(phone.sync.vaultId).toBe('vault-1');
  });

  it('a QR used twice says it has expired', async () => {
    const qr = net.pairingCode();
    await phoneApp(makePhone(), net).actions.prepareConnect(qr);
    await expect(phoneApp(makePhone(), net).actions.prepareConnect(qr)).rejects.toMatchObject({
      code: 'PAIRING_EXPIRED',
    });
  });

  it('cancelling revokes the key made while checking', async () => {
    const app = phoneApp(makePhone(), net);
    const plan = await app.actions.prepareConnect(net.pairingCode());
    expect(net.activeKeys()).toHaveLength(1);
    await app.actions.cancelConnect(plan);
    expect(net.activeKeys()).toHaveLength(0);
  });

  it('refuses a second server while one is connected', async () => {
    const app = phoneApp(makePhone(), net);
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    await expect(app.actions.prepareConnect(net.pairingCode())).rejects.toThrow(/Stop syncing first/);
  });
});

describe('a phone disconnected in the web app', () => {
  it('says so, then Connect again keeps its addresses and unsent changes, and sends them', async () => {
    const phone = makePhone();
    const app = phoneApp(phone, net);
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    await app.actions.setAddress('away', AWAY_URL);
    const oldKey = app.session.connection!.apiKey;

    net.revoke(oldKey);
    await app.actions.saveNewDevice({ name: 'Made after the revoke', codes: [{ payload: HOMEKIT }] });
    await app.actions.sync();
    expect(app.session.state.revoked).toBe(true);
    expect(app.sync.status.lastSyncError).toMatch(/disconnected from PairBasket in the web app/);
    expect(phone.sync.pendingCount()).toBeGreaterThan(0);

    // A new QR from the web app: the same vault, so just a new key.
    const plan = await app.actions.prepareConnect(net.pairingCode());
    expect(plan.again).toBe(true);
    expect(plan.merge).toBeNull();
    await app.actions.connect(plan);

    expect(app.session.connection).toMatchObject({ serverUrl: SERVER_URL, awayUrl: AWAY_URL });
    expect(app.session.connection!.apiKey).not.toBe(oldKey);
    expect(app.session.state.revoked).toBe(false);
    expect(phone.sync.pendingCount()).toBe(0);
    expect(server.store.listDevices().map((d) => d.name)).toContain('Made after the revoke');
  });

  it('connecting to a different vault instead is a merge, not a key change', async () => {
    const phone = makePhone();
    const app = phoneApp(phone, net);
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    net.revoke(app.session.connection!.apiKey);
    await app.actions.sync();

    // A QR from another PairBasket: the same phone, its key revoked, reaching the other server.
    const other = serverApi(makeServer(), { vaultId: 'vault-2' });
    const moved = phoneApp(phone, other, app.storage.saved);
    moved.session.markFailed(new KeyRevokedError());
    const plan = await moved.actions.prepareConnect(other.pairingCode());
    expect(plan.again).toBe(false);
  });
});

describe('the main key', () => {
  it('an old connection with the main key is swapped for the phone’s own key on the first sync', async () => {
    const phone = makePhone();
    phone.sync.begin(phone.store, false);
    const app = phoneApp(phone, net, { serverUrl: SERVER_URL, apiKey: MAIN_KEY, awayUrl: null });
    await app.actions.sync();
    expect(app.storage.saved?.apiKey).toMatch(/^pbd\./);
    expect(net.activeKeys()).toEqual([{ id: 'k1', name: 'Test phone' }]);
    // The sync after the swap used the new key, not the main one.
    expect(net.keyed).toContain('createPhoneKey main');
    const syncs = net.keyed.filter((k) => k.startsWith('sync'));
    expect(syncs.length).toBeGreaterThan(0);
    expect(syncs.every((k) => k.endsWith(' phone'))).toBe(true);
    expect(app.sync.status.lastSyncError).toBeNull();
  });

  it('a server from before phone keys keeps the main key', async () => {
    const old = serverApi(server, { phoneKeys: false });
    const phone = makePhone();
    phone.sync.begin(phone.store, false);
    const app = phoneApp(phone, old, { serverUrl: SERVER_URL, apiKey: MAIN_KEY, awayUrl: null });
    await app.actions.sync();
    expect(app.storage.saved?.apiKey ?? MAIN_KEY).toBe(MAIN_KEY);
    expect(app.sync.status.lastSyncError).toBeNull();
  });
});

describe('syncing', () => {
  async function connected() {
    const phone = makePhone();
    const app = phoneApp(phone, net);
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    return { phone, app };
  }

  it('keeps links on the phone while the server is too old, and sends them once it’s updated', async () => {
    server.setOld(true);
    const { phone, app } = await connected();
    expect(app.sync.status.serverFeatures).toEqual([]);
    const device = await app.actions.saveNewDevice({ name: 'Lamp', codes: [{ payload: CHIP_QR }] });
    const link = { source: 'homeassistant', id: 'a'.repeat(32) };
    await app.actions.updateDevice(device.id, { external: [link] });
    await app.actions.sync();
    // The server ignored it, and its answers don't take it off the phone.
    server.store.updateDevice(device.id, { notes: 'Edited on the web' });
    await app.actions.sync();
    expect(phone.store.getDevice(device.id)).toMatchObject({ notes: 'Edited on the web', external: [link] });
    expect(server.store.getDevice(device.id)!.external).toEqual([]);

    // Another device linked on the phone too, which someone then links on the web once the
    // server is updated.
    const plug = await app.actions.saveNewDevice({ name: 'Plug', codes: [{ payload: OTHER_CODE }] });
    await app.actions.updateDevice(plug.id, { external: [{ source: 'homeassistant', id: 'b'.repeat(32) }] });
    await app.actions.sync();

    // The server is updated: the next sync sends what the phone kept, where the server has none.
    server.setOld(false);
    const onWeb = { source: 'homeassistant', id: 'c'.repeat(32) };
    server.store.updateDevice(plug.id, { external: [onWeb] });
    await app.actions.sync();
    expect(app.sync.status.serverFeatures).toContain('externalIds');
    expect(server.store.getDevice(device.id)!.external).toEqual([link]);
    expect(phone.store.getDevice(device.id)!.external).toEqual([link]);
    // The web's link stays, and the phone takes it.
    expect(server.store.getDevice(plug.id)!.external).toEqual([onWeb]);
    expect(phone.store.getDevice(plug.id)!.external).toEqual([onWeb]);
    expect(phone.sync.pendingCount()).toBe(0);
  });

  it('offline: says so, keeps the changes, and catches up when the server is back', async () => {
    const { phone, app } = await connected();
    server.setDown(true);
    await app.actions.saveNewDevice({ name: 'Offline lamp', codes: [{ payload: CHIP_QR }] });
    await app.actions.sync();
    expect(app.session.state).toMatchObject({ online: false, route: null });
    expect(app.sync.status.lastSyncError).toMatch(/Couldn’t reach PairBasket/);
    expect(phone.sync.pendingCount()).toBeGreaterThan(0);

    server.setDown(false);
    await app.actions.sync();
    expect(app.session.state.online).toBe(true);
    expect(app.sync.status.lastSyncError).toBeNull();
    expect(server.store.listDevices().map((d) => d.name)).toEqual(['Offline lamp']);
  });

  it('being offline doesn’t forget that the key was revoked', async () => {
    const { app } = await connected();
    net.revoke(app.session.connection!.apiKey);
    await app.actions.sync();
    server.setDown(true);
    await app.actions.sync();
    expect(app.session.state).toMatchObject({ revoked: true, online: false });
  });

  it('asking to sync during a sync runs it once more after, however many times it was asked', async () => {
    const { app } = await connected();
    net.calls.length = 0;
    await Promise.all([app.actions.sync(), app.actions.sync(), app.actions.sync()]);
    // Two runs: the first, and one more for the requests made during it.
    expect(net.calls.filter((c) => c === 'syncPull').length).toBe(2);
  });

  it('a full pull asked for during a sync isn’t lost', async () => {
    const { phone, app } = await connected();
    const real = phone.sync.run.bind(phone.sync);
    const full: (boolean | undefined)[] = [];
    let during: Promise<void> | undefined;
    phone.sync.run = async (transport, options) => {
      full.push(options?.full);
      // A restore asks for a full pull while this sync is already under way.
      during ??= app.sync.run({ full: true });
      return real(transport, options);
    };
    await app.actions.sync();
    await during;
    expect(full).toEqual([false, true]);
  });

  it('a full pull that fails is full again at the next sync', async () => {
    const { phone, app } = await connected();
    const run = vi.spyOn(phone.sync, 'run');
    server.setDown(true);
    await app.sync.run({ full: true });
    server.setDown(false);
    await app.actions.sync();
    await app.actions.sync();
    expect(run.mock.calls.map(([, options]) => options?.full)).toEqual([true, false]);
  });

  it('a burst of changes syncs once, a moment after the last', async () => {
    const { app } = await connected();
    vi.useFakeTimers();
    net.calls.length = 0;
    await app.actions.saveNewDevice({ name: 'One', codes: [{ payload: CHIP_QR }] });
    await vi.advanceTimersByTimeAsync(1000);
    await app.actions.saveNewDevice({ name: 'Two', codes: [{ payload: HOMEKIT }] });
    await vi.advanceTimersByTimeAsync(1999);
    expect(net.calls).not.toContain('syncPull');
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(net.calls.filter((c) => c === 'syncPull')).toHaveLength(1));
    expect(server.store.listDevices()).toHaveLength(2);
  });

  it('without a server, a sync only empties expired Trash', async () => {
    const phone = makePhone();
    const app = phoneApp(phone, net);
    await app.actions.sync();
    expect(net.calls).toEqual([]);
  });
});

describe('addresses', () => {
  it('says what checking an address found, and saves it either way', async () => {
    const app = phoneApp(makePhone(), net);
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    expect(await app.actions.setAddress('home', SERVER_URL)).toBe('verified');
    // Nothing answers at the away address here.
    expect(await app.actions.setAddress('away', AWAY_URL)).toBe('unreachable');
    expect(app.storage.saved?.awayUrl).toBe(AWAY_URL);
    expect(await app.actions.setAddress('away', null)).toBe('removed');
    await expect(app.actions.setAddress('home', '')).rejects.toThrow(/can’t be empty/);

    net.revoke(app.session.connection!.apiKey);
    expect(await app.actions.setAddress('home', SERVER_URL)).toBe('revoked');
    expect(app.session.state.revoked).toBe(true);
  });

  it('refuses plain http outside the home network', async () => {
    const app = phoneApp(makePhone(), net);
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    await expect(app.actions.setAddress('away', 'http://example.com')).rejects.toThrow(/needs https/);
  });
});

describe('disconnecting', () => {
  it('forgets the server and its key; the devices stay on the phone', async () => {
    const phone = makePhone();
    const app = phoneApp(phone, net);
    await app.actions.saveNewDevice({ name: 'Kept', codes: [{ payload: CHIP_QR }] });
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    await app.actions.disconnect();
    expect(app.storage.saved).toBeNull();
    expect(app.session.state).toEqual({ connection: null, route: null, online: null, revoked: false });
    expect(app.sync.status).toMatchObject({ lastSyncError: null, lastSyncedAt: null });
    expect(phone.sync.recording).toBe(false);
    expect(phone.store.listDevices().map((d) => d.name)).toEqual(['Kept']);
    await expect(app.actions.listBackups()).rejects.toThrow(/needs a PairBasket server/);
  });
});

describe('restoring a backup', () => {
  it('without a server, into the phone; with one, on the server, then pulled', async () => {
    const source = makePhone();
    await source.createDevice({ name: 'From the file', codes: [{ payload: CHIP_QR }] });
    const bundle = JSON.parse(source.exportFile('json', 'test').text) as unknown;

    const alone = makePhone();
    const local = phoneApp(alone, net);
    const preview = await local.actions.restoreBackup(bundle, { dryRun: true, strategy: 'skip' });
    expect(preview.added).toBe(1);
    expect(alone.store.listDevices()).toHaveLength(0);
    await local.actions.restoreBackup(bundle, { dryRun: false, strategy: 'skip' });
    expect(alone.store.listDevices().map((d) => d.name)).toEqual(['From the file']);

    const phone = makePhone();
    const app = phoneApp(phone, net);
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    await app.actions.restoreBackup(bundle, { dryRun: false, strategy: 'skip' });
    expect(server.store.listDevices().map((d) => d.name)).toEqual(['From the file']);
    expect(phone.store.listDevices().map((d) => d.name)).toEqual(['From the file']);
  });
});

describe('opening the vault', () => {
  it('a saved connection that isn’t syncing yet starts, sending what the phone has', async () => {
    const phone = makePhone();
    await phone.createDevice({ name: 'Before sync', codes: [{ payload: CHIP_QR }] });
    const connection = { serverUrl: SERVER_URL, apiKey: MAIN_KEY, awayUrl: null };
    const opened = await openVault({
      createLocal: () => phone,
      loadConnection: async () => connection,
      loadPrefs: async () => ({ lookupMakerModel: false }) as never,
    });
    expect(opened.connection).toEqual(connection);
    expect(opened.prefs.lookupMakerModel).toBe(false);
    expect(phone.sync.recording).toBe(true);
    expect(phone.sync.pendingCount()).toBeGreaterThan(0);
  });

  it('a phone with only areas or tags sends them too', async () => {
    const phone = makePhone();
    phone.store.createArea({ name: 'Garage' });
    await openVault({
      createLocal: () => phone,
      loadConnection: async () => ({ serverUrl: SERVER_URL, apiKey: MAIN_KEY, awayUrl: null }),
      loadPrefs: async () => ({ lookupMakerModel: true }) as never,
    });
    expect(phone.sync.pendingCount()).toBeGreaterThan(0);
  });

  it('without a connection, nothing is recorded', async () => {
    const phone = makePhone();
    await openVault({
      createLocal: () => phone,
      loadConnection: async () => null,
      loadPrefs: async () => ({ lookupMakerModel: true }) as never,
    });
    expect(phone.sync.recording).toBe(false);
  });

  it('does not persist serverFeatures if catch-up sync fails before completing', async () => {
    const phone = makePhone();
    server.setOld(true);
    const app = phoneApp(phone, net);
    await app.actions.connect(await app.actions.prepareConnect(net.pairingCode()));
    const d = await app.actions.saveNewDevice({ name: 'Lamp', codes: [{ payload: CHIP_QR }] });
    await app.actions.updateDevice(d.id, { external: [{ source: 'homeassistant', id: 'light.lamp' }] });
    await app.actions.sync();
    expect(phone.sync.serverFeatures).toEqual([]);

    // Server upgrades to support externalIds, but fails mid-pull before catch-up finishes.
    server.setOld(false);
    const failOnce = vi.spyOn(server.transport, 'pull').mockRejectedValueOnce(new Error('Network drop'));
    await app.actions.sync();
    failOnce.mockRestore();

    expect(phone.sync.serverFeatures).toEqual([]);
    expect(server.store.getDevice(d.id)!.external).toEqual([]);

    // Next successful sync still runs catch-up and sends the missing external id.
    await app.actions.sync();
    expect(phone.sync.serverFeatures).toContain('externalIds');
    expect(server.store.getDevice(d.id)!.external).toEqual([{ source: 'homeassistant', id: 'light.lamp' }]);
  });
});
