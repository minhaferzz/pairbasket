import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { withHomeAssistant } from '../src/services/homeAssistant.js';
import { ConnectionLimiter, type WebSocketFactory, type WebSocketLike } from '../src/services/webSocketClient.js';

const TOKEN = 'good-token';
const LAMP = 'a'.repeat(32);
const LOCK = 'b'.repeat(32);

/** Home Assistant's registries, as its WebSocket API sends them. */
const REGISTRY = {
  'config/device_registry/list': [
    {
      id: LAMP,
      name: 'Hue lamp',
      name_by_user: 'Desk lamp',
      manufacturer: 'Signify',
      model: 'LCA001',
      serial_number: null,
      area_id: 'office',
      entry_type: null,
      disabled_by: null,
      identifiers: [['hue', '00:17']],
    },
    {
      id: LOCK,
      name: 'Front door',
      name_by_user: null,
      manufacturer: 'Yale',
      model: 'YRD256',
      serial_number: 'SN-1',
      area_id: null,
      entry_type: null,
      disabled_by: null,
      identifiers: [['homekit_controller:accessory-id', '1-5']],
    },
    {
      id: 'c'.repeat(32),
      name: 'Supervisor',
      manufacturer: 'Home Assistant',
      entry_type: 'service',
      disabled_by: null,
    },
    { id: 'd'.repeat(32), name: 'Old plug', manufacturer: 'Eve', entry_type: null, disabled_by: 'user' },
  ],
  'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
};

type Commands = Record<string, unknown | ((message: Record<string, unknown>) => unknown)>;

/**
 * A stand-in for Home Assistant's WebSocket API. `behaviour` makes it fail in the ways it can;
 * `commands` answers more of them, or differently: a function is given the message sent.
 */
function fakeHomeAssistant(
  behaviour: 'ok' | 'refuse' | 'silent' | 'unreachable' | 'stalls' | 'other' = 'ok',
  commands: Commands = REGISTRY
) {
  const opened: string[] = [];
  const factory: WebSocketFactory = (url) => {
    opened.push(url);
    const listeners: Record<string, ((event?: any) => void)[]> = {};
    const emit = (type: string, event?: unknown) => listeners[type]?.forEach((l) => l(event));
    const reply = (message: unknown) => setTimeout(() => emit('message', { data: JSON.stringify(message) }), 0);
    const socket: WebSocketLike = {
      addEventListener: (type: string, listener: (event?: any) => void) => {
        (listeners[type] ??= []).push(listener);
      },
      close: () => {},
      send: (data) => {
        const message = JSON.parse(data);
        if (message.type === 'auth') {
          if (behaviour === 'stalls') return;
          reply(
            message.access_token === TOKEN && behaviour !== 'refuse'
              ? { type: 'auth_ok', ha_version: '2026.12.1' }
              : { type: 'auth_invalid', message: 'Invalid access token' }
          );
          return;
        }
        const answer = commands[message.type];
        const result = typeof answer === 'function' ? answer(message) : answer;
        reply(
          result
            ? { id: message.id, type: 'result', success: true, result }
            : { id: message.id, type: 'result', success: false, error: { message: 'Unknown command.' } }
        );
      },
    };
    setTimeout(() => {
      if (behaviour === 'unreachable') emit('error');
      // Something else listening: it answers, but not as Home Assistant does.
      else if (behaviour === 'other') emit('message', { data: 'SSH-2.0-OpenSSH_9.6 internal-host' });
      else if (behaviour !== 'silent') emit('message', { data: JSON.stringify({ type: 'auth_required' }) });
    }, 0);
    return socket;
  };
  return { factory, opened };
}

const tempDirs: string[] = [];
const contexts: ServerContext[] = [];

function server(webSocket: WebSocketFactory, overrides: Parameters<typeof loadConfig>[0] = {}): ServerContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-ha-'));
  tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({
      dataDir: dir,
      dclLookupEnabled: false,
      autoJsonMirror: false,
      webDistDir: path.join(dir, 'none'),
      ...overrides,
    }),
    { homeAssistantWebSocket: webSocket }
  );
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length) contexts.pop()!.close();
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

async function call(ctx: ServerContext, method: string, url: string, body?: unknown) {
  const res = await ctx.app.request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

const BASE = '/api/v1/integrations/home-assistant';

describe('Connecting to Home Assistant', () => {
  it('saves the address as its origin, and never sends the token back', async () => {
    const ctx = server(fakeHomeAssistant().factory);
    expect((await call(ctx, 'GET', '/api/v1/settings')).body.homeAssistant).toEqual({
      url: null,
      hasToken: false,
      ignored: [],
    });

    const saved = await call(ctx, 'PUT', BASE, {
      url: 'http://homeassistant.local:8123/lovelace/0',
      token: TOKEN,
    });
    expect(saved).toEqual({
      status: 200,
      body: { url: 'http://homeassistant.local:8123', hasToken: true, ignored: [] },
    });
    const settings = await call(ctx, 'GET', '/api/v1/settings');
    expect(settings.body.homeAssistant).toEqual({
      url: 'http://homeassistant.local:8123',
      hasToken: true,
      ignored: [],
    });
    expect(JSON.stringify(settings.body)).not.toContain(TOKEN);

    // A blank token keeps the saved one for the same address, but not for a new one.
    expect((await call(ctx, 'PUT', BASE, { url: 'http://homeassistant.local:8123' })).status).toBe(200);
    const moved = await call(ctx, 'PUT', BASE, { url: 'http://elsewhere.example:8123' });
    expect(moved).toMatchObject({ status: 400, body: { error: { code: 'HA_TOKEN_REQUIRED' } } });

    expect((await call(ctx, 'PUT', BASE, { url: 'ftp://homeassistant.local', token: TOKEN })).status).toBe(400);

    expect(await call(ctx, 'DELETE', BASE)).toEqual({ status: 200, body: { url: null, hasToken: false, ignored: [] } });
  });

  it('tests a connection, typed or saved, and says why one fails', async () => {
    const ha = fakeHomeAssistant();
    const ctx = server(ha.factory);
    const typed = await call(ctx, 'POST', `${BASE}/test`, { url: 'https://ha.example.com/', token: TOKEN });
    expect(typed).toEqual({ status: 200, body: { version: '2026.12.1', deviceCount: 2 } });
    expect(ha.opened).toEqual(['wss://ha.example.com/api/websocket']);
    // Nothing was saved.
    expect((await call(ctx, 'POST', `${BASE}/test`, {})).body.error.code).toBe('HA_NOT_SET_UP');

    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: 'wrong' });
    const refused = await call(ctx, 'POST', `${BASE}/test`, {});
    expect(refused).toMatchObject({ status: 502, body: { error: { code: 'HA_AUTH_FAILED' } } });
  });

  it('reports Home Assistant that can’t be reached, or doesn’t answer in time', async () => {
    const unreachable = server(fakeHomeAssistant('unreachable').factory);
    await call(unreachable, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
    expect((await call(unreachable, 'GET', `${BASE}/devices`)).body.error.code).toBe('HA_UNREACHABLE');

    // Once it's known to be Home Assistant, a timeout says so.
    await expect(
      withHomeAssistant({ url: 'http://ha.local:8123', token: TOKEN }, async () => 'never', {
        webSocket: fakeHomeAssistant('stalls').factory,
        timeoutMs: 20,
      })
    ).rejects.toMatchObject({ code: 'HA_TIMEOUT' });
  });

  it('gives one answer for any address that isn’t Home Assistant, so it can’t map the network', async () => {
    const tried = async (behaviour: 'unreachable' | 'silent' | 'other') => {
      const err = await withHomeAssistant({ url: 'http://10.0.0.5:22', token: TOKEN }, async () => 'never', {
        webSocket: fakeHomeAssistant(behaviour).factory,
        timeoutMs: 20,
      }).catch((e: unknown) => e as { code: string; message: string });
      return { code: (err as { code: string }).code, message: (err as { message: string }).message };
    };
    const answers = await Promise.all([tried('unreachable'), tried('silent'), tried('other')]);
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]).toMatchObject({ code: 'HA_UNREACHABLE' });
    expect(answers[0]!.message).not.toMatch(/SSH|internal-host/);
  });

  it('limits connections to Home Assistant, at once and in a minute', async () => {
    let now = 0;
    const limiter = new ConnectionLimiter({ concurrent: 1, perMinute: 2 }, () => now);
    const first = limiter.acquire()!;
    expect(limiter.acquire()).toBeNull();
    first();
    first();
    limiter.acquire()!();
    expect(limiter.acquire()).toBeNull();
    now = 60_001;
    expect(limiter.acquire()).not.toBeNull();

    // Past the limit, the routes answer 429 without connecting.
    const ha = fakeHomeAssistant();
    const ctx = server(ha.factory);
    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
    const answers = [];
    for (let i = 0; i < 21; i++) answers.push((await call(ctx, 'POST', `${BASE}/test`, {})).status);
    expect(answers.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(answers[20]).toBe(429);
    expect(ha.opened).toHaveLength(20);
  });

  it('lists Home Assistant’s devices, without service entries or disabled ones', async () => {
    const ctx = server(fakeHomeAssistant().factory);
    expect((await call(ctx, 'GET', `${BASE}/devices`)).status).toBe(409);
    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
    const list = await call(ctx, 'GET', `${BASE}/devices`);
    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      url: 'http://ha.local:8123',
      version: '2026.12.1',
      devices: [
        {
          id: LAMP,
          name: 'Desk lamp',
          manufacturer: 'Signify',
          model: 'LCA001',
          serialNumber: null,
          area: 'Office',
          integration: 'hue',
        },
        {
          id: LOCK,
          name: 'Front door',
          manufacturer: 'Yale',
          model: 'YRD256',
          serialNumber: 'SN-1',
          area: null,
          integration: 'homekit_controller',
        },
      ],
      smartStart: { status: 'noZWave', codes: 0 },
      fetchedAt: expect.any(String),
    });
  });

  it('caches devices on the server, refreshes on ?refresh=1, coalesces concurrent fetches, clears on save/delete, and excludes cache from backups', async () => {
    const ha = fakeHomeAssistant();
    const ctx = server(ha.factory);
    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });

    const first = await call(ctx, 'GET', `${BASE}/devices`);
    const second = await call(ctx, 'GET', `${BASE}/devices`);
    expect(first.status).toBe(200);
    expect(second.body.fetchedAt).toBe(first.body.fetchedAt);
    expect(ha.opened).toHaveLength(1);

    // Concurrent refresh=1 calls share one live WebSocket connection.
    await new Promise((r) => setTimeout(r, 15));
    const [r1, r2] = await Promise.all([
      call(ctx, 'GET', `${BASE}/devices?refresh=1`),
      call(ctx, 'GET', `${BASE}/devices?refresh=1`),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r1.body.fetchedAt).toBe(r2.body.fetchedAt);
    expect(r1.body.fetchedAt).not.toBe(first.body.fetchedAt);
    expect(ha.opened).toHaveLength(2);

    // Backup snapshot strips integration_cache rows.
    const snapshot = await ctx.backup.runSnapshot();
    expect(snapshot.status).toBe('success');
    const snapDb = new Database(path.join(ctx.config.backupsDir, snapshot.filePath!), { readonly: true });
    try {
      const count = (snapDb.prepare('SELECT COUNT(*) AS n FROM integration_cache').get() as { n: number }).n;
      expect(count).toBe(0);
    } finally {
      snapDb.close();
    }

    // Re-saving or disconnecting clears the cache so the next read fetches live.
    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
    await call(ctx, 'GET', `${BASE}/devices`);
    expect(ha.opened).toHaveLength(3);

    await call(ctx, 'DELETE', BASE);
    const remaining = (
      ctx.dbHandle.sqlite.prepare('SELECT COUNT(*) AS n FROM integration_cache').get() as { n: number }
    ).n;
    expect(remaining).toBe(0);
  });

  describe('Z-Wave codes from the SmartStart list', () => {
    const SWITCH = 'e'.repeat(32);
    const FAN = 'f'.repeat(32);
    const DSK = '58159-12345-23456-34567-45678-56789-01234-12345';
    const ENTRY = '01KEQM5H0521KHHA2H88RKPYTT';
    const zwave = (id: string, name: string) => ({
      id,
      name,
      name_by_user: null,
      manufacturer: 'Zooz',
      model: 'ZEN71',
      area_id: null,
      entry_type: null,
      disabled_by: null,
      identifiers: [['zwave_js', `3612158797-${id === SWITCH ? 8 : 9}`]],
    });
    const sent: Record<string, unknown>[] = [];
    const withZWave = (admin: boolean, provisioning: unknown = undefined): Commands => ({
      ...REGISTRY,
      'config/device_registry/list': [
        ...REGISTRY['config/device_registry/list'],
        zwave(SWITCH, 'Hall switch'),
        zwave(FAN, 'Living fan'),
      ],
      'auth/current_user': { id: 'u1', is_admin: admin },
      'config_entries/get': (m: Record<string, unknown>) =>
        m.domain === 'zwave_js'
          ? [
              { entry_id: ENTRY, domain: 'zwave_js', state: 'loaded' },
              { entry_id: 'not-loaded', domain: 'zwave_js', state: 'setup_retry' },
            ]
          : [],
      ...(provisioning === undefined
        ? {}
        : {
            'zwave_js/get_provisioning_entries': (m: Record<string, unknown>) => {
              sent.push(m);
              return provisioning;
            },
          }),
    });

    it('gives a device on the list its DSK, by Home Assistant’s device id', async () => {
      sent.length = 0;
      const provisioning = [
        { dsk: DSK, securityClasses: [0, 1], status: 0, nodeId: 8, device_id: SWITCH },
        // Not joined yet: no device to give it to.
        { dsk: '11111-22222-33333-44444-55555-66666-77777-88888', securityClasses: [0], status: 0 },
        // Not a DSK.
        { dsk: 'nonsense', device_id: FAN },
      ];
      const ctx = server(fakeHomeAssistant('ok', withZWave(true, provisioning)).factory);
      await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
      const list = await call(ctx, 'GET', `${BASE}/devices`);
      expect(list.status).toBe(200);
      expect(list.body.smartStart).toEqual({ status: 'read', codes: 1 });
      const byId = new Map(list.body.devices.map((d: any) => [d.id, d]));
      expect((byId.get(SWITCH) as any).zwaveDsk).toBe(DSK);
      expect(byId.get(FAN)).not.toHaveProperty('zwaveDsk');
      expect(byId.get(LAMP)).not.toHaveProperty('zwaveDsk');
      // Only the loaded Z-Wave JS entry is asked.
      expect(sent.map((m) => m.entry_id)).toEqual([ENTRY]);
    });

    it('says so when the list has no devices on it', async () => {
      const ctx = server(fakeHomeAssistant('ok', withZWave(true, [])).factory);
      await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
      expect((await call(ctx, 'GET', `${BASE}/devices`)).body.smartStart).toEqual({ status: 'read', codes: 0 });
    });

    it('doesn’t ask for the list with a token that isn’t an administrator’s', async () => {
      sent.length = 0;
      const ctx = server(fakeHomeAssistant('ok', withZWave(false, [{ dsk: DSK, device_id: SWITCH }])).factory);
      await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
      const list = await call(ctx, 'GET', `${BASE}/devices`);
      expect(list.status).toBe(200);
      expect(list.body.smartStart).toEqual({ status: 'notAdmin', codes: 0 });
      expect(list.body.devices.some((d: any) => d.zwaveDsk)).toBe(false);
      expect(sent).toEqual([]);
    });

    it('still lists the devices when the list can’t be read', async () => {
      // No answer for get_provisioning_entries: Home Assistant says it failed.
      const ctx = server(fakeHomeAssistant('ok', withZWave(true)).factory);
      await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
      const list = await call(ctx, 'GET', `${BASE}/devices`);
      expect(list.status).toBe(200);
      expect(list.body.devices).toHaveLength(4);
      expect(list.body.smartStart).toEqual({ status: 'failed', codes: 0 });
    });
  });

  it('is set up in the web app only, not with a phone key', async () => {
    const mainKey = 'main-key-0123456789abcdefghij';
    const ctx = server(fakeHomeAssistant().factory, { authMode: 'apikey', apiKey: mainKey });
    const made = await ctx.app.request('/api/v1/auth/devices', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mainKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Phone' }),
    });
    const phoneKey = ((await made.json()) as any).token as string;
    const res = await ctx.app.request(`${BASE}/devices`, { headers: { Authorization: `Bearer ${phoneKey}` } });
    expect(res.status).toBe(403);
    const ignore = await ctx.app.request(`${BASE}/ignored`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${phoneKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ add: [LAMP] }),
    });
    expect(ignore.status).toBe(403);
  });
});

describe('The Home Assistant summary (dashboard strip)', () => {
  it('counts devices and links, with Home Assistant’s counts from the saved copy, readable with a phone key', async () => {
    const mainKey = 'main-key-0123456789abcdefghij';
    const ctx = server(fakeHomeAssistant().factory, { authMode: 'apikey', apiKey: mainKey });
    const as = (key: string) => async (method: string, url: string, body?: unknown) => {
      const res = await ctx.app.request(url, {
        method,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, body: (await res.json()) as any };
    };
    const main = as(mainKey);
    const phoneKey = (await main('POST', '/api/v1/auth/devices', { name: 'Phone' })).body.token as string;
    const phone = as(phoneKey);

    // Same name, maker and model as Home Assistant's desk lamp: a clear match, so suggested.
    await main('POST', '/api/v1/devices', {
      name: 'Desk lamp',
      manufacturer: 'Signify',
      model: 'LCA001',
      codes: [{ payload: '3497-011-2332' }],
    });
    const plug = (await main('POST', '/api/v1/devices', { codes: [{ payload: '48291357' }] })).body.id as string;
    // Linked to a Home Assistant device it no longer has.
    await main('PATCH', `/api/v1/devices/${plug}`, { external: [{ source: 'homeassistant', id: 'e'.repeat(32) }] });

    // Not connected: local counts only.
    expect((await phone('GET', `${BASE}/summary`)).body).toEqual({
      connected: false,
      total: 2,
      linked: 1,
      suggested: null,
      zwaveCodes: null,
      needsRepair: null,
      fetchedAt: null,
    });

    await main('PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
    const summary = await phone('GET', `${BASE}/summary`);
    expect(summary).toEqual({
      status: 200,
      body: {
        connected: true,
        total: 2,
        linked: 1,
        suggested: 1,
        zwaveCodes: 0,
        needsRepair: 1,
        fetchedAt: expect.any(String),
      },
    });
    // Numbers only: no Home Assistant names or ids reach the phone.
    expect(JSON.stringify(summary.body)).not.toContain('Desk lamp');
    expect(JSON.stringify(summary.body)).not.toContain(LAMP);
    // The phone still can't read the device list itself.
    expect((await phone('GET', `${BASE}/devices`)).status).toBe(403);
  });

  it('keeps the local counts when Home Assistant can’t be reached', async () => {
    const ctx = server(fakeHomeAssistant('unreachable').factory);
    await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload: '3497-011-2332' }] });
    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
    expect((await call(ctx, 'GET', `${BASE}/summary`)).body).toEqual({
      connected: true,
      total: 1,
      linked: 0,
      suggested: null,
      zwaveCodes: null,
      needsRepair: null,
      fetchedAt: null,
    });
  });
});

describe('Linking devices to Home Assistant in bulk', () => {
  it('links each, reporting ones taken or missing', async () => {
    const ctx = server(fakeHomeAssistant().factory);
    const create = async (payload: string) =>
      (await call(ctx, 'POST', '/api/v1/devices', { codes: [{ payload }] })).body.id as string;
    const lamp = await create('3497-011-2332');
    const lock = await create('1003-040-6858');
    const plug = await create('48291357');
    await call(ctx, 'PATCH', `/api/v1/devices/${plug}`, { external: [{ source: 'homeassistant', id: LOCK }] });

    const result = await call(ctx, 'POST', `${BASE}/links`, {
      links: [
        { deviceId: lamp, haDeviceId: LAMP.toUpperCase() },
        { deviceId: lock, haDeviceId: LOCK },
        { deviceId: 'nope', haDeviceId: 'e'.repeat(32) },
      ],
    });
    expect(result).toEqual({
      status: 200,
      body: {
        linked: 1,
        results: [
          { deviceId: lamp, haDeviceId: LAMP, outcome: 'linked', existingDeviceId: null },
          { deviceId: lock, haDeviceId: LOCK, outcome: 'taken', existingDeviceId: plug },
          { deviceId: 'nope', haDeviceId: 'e'.repeat(32), outcome: 'missing', existingDeviceId: null },
        ],
      },
    });
    expect((await call(ctx, 'GET', `/api/v1/devices/${lamp}`)).body).toMatchObject({
      external: [{ source: 'homeassistant', id: LAMP }],
    });
    expect((await call(ctx, 'POST', `${BASE}/links`, { links: [{ deviceId: lamp, haDeviceId: 'x' }] })).status).toBe(
      400
    );
    // The same device twice: refused, rather than both reported linked with only the last kept.
    const twice = {
      links: [
        { deviceId: lamp, haDeviceId: LAMP },
        { deviceId: lamp, haDeviceId: LOCK },
      ],
    };
    expect((await call(ctx, 'POST', `${BASE}/links`, twice)).status).toBe(400);
  });
});

describe('Ignoring Home Assistant devices', () => {
  it('keeps the list on the server, past Disconnect, and checks the ids', async () => {
    const ctx = server(fakeHomeAssistant().factory);
    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });

    const added = await call(ctx, 'POST', `${BASE}/ignored`, { add: [LOCK, LAMP.toUpperCase()] });
    expect(added).toEqual({
      status: 200,
      body: { url: 'http://ha.local:8123', hasToken: true, ignored: [LAMP, LOCK] },
    });
    const removed = await call(ctx, 'POST', `${BASE}/ignored`, { remove: [LOCK] });
    expect(removed.body.ignored).toEqual([LAMP]);
    expect((await call(ctx, 'POST', `${BASE}/ignored`, { add: ['not-an-id'] })).status).toBe(400);

    // Disconnecting forgets the address and token, not what's ignored.
    expect((await call(ctx, 'DELETE', BASE)).body).toEqual({ url: null, hasToken: false, ignored: [LAMP] });
    expect((await call(ctx, 'GET', '/api/v1/settings')).body.homeAssistant.ignored).toEqual([LAMP]);
  });

  it('puts the list in exports and backups, restores it on import, and keeps the token out', async () => {
    const ctx = server(fakeHomeAssistant().factory);
    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });
    await call(ctx, 'POST', `${BASE}/ignored`, { add: [LAMP] });

    const exported = await call(ctx, 'GET', '/api/v1/export');
    expect(exported.body.homeAssistantIgnored).toEqual([LAMP]);

    // The backup: the JSON has the list; the database copy has the list but not the token.
    const snapshot = await ctx.backup.runSnapshot();
    expect(snapshot.status).toBe('success');
    const dir = ctx.config.backupsDir;
    const json = JSON.parse(fs.readFileSync(path.join(dir, snapshot.filePath!.replace(/\.db$/, '.json')), 'utf8'));
    expect(json.homeAssistantIgnored).toEqual([LAMP]);
    const dbBytes = fs.readFileSync(path.join(dir, snapshot.filePath!));
    expect(dbBytes.includes(Buffer.from(TOKEN))).toBe(false);
    expect(dbBytes.includes(Buffer.from(LAMP))).toBe(true);
    expect(fs.existsSync(path.join(dir, `${snapshot.filePath}-wal`))).toBe(false);
    // The server's own copy still has its token.
    expect((await call(ctx, 'POST', `${BASE}/test`, {})).status).toBe(200);

    // Importing the export somewhere else ignores the same devices, alongside its own.
    const other = server(fakeHomeAssistant().factory);
    await call(other, 'POST', `${BASE}/ignored`, { add: [LOCK] });
    const dryRun = await call(other, 'POST', '/api/v1/import?dryRun=true', exported.body);
    expect(dryRun.status).toBe(200);
    expect((await call(other, 'GET', '/api/v1/settings')).body.homeAssistant.ignored).toEqual([LOCK]);
    expect((await call(other, 'POST', '/api/v1/import', exported.body)).status).toBe(200);
    expect((await call(other, 'GET', '/api/v1/settings')).body.homeAssistant.ignored).toEqual([LAMP, LOCK]);
  });

  it('guards duplicate auth_ok, handles send throws, skips SmartStart on /test, reads multi-identifier zwave_js, and mirrors /ignored', async () => {
    let calls = 0;
    const duplicateAuthFactory: WebSocketFactory = () => {
      const listeners: Record<string, ((event?: any) => void)[]> = {};
      const emit = (type: string, event?: unknown) => listeners[type]?.forEach((l) => l(event));
      const socket: WebSocketLike = {
        addEventListener: (type, listener) => {
          (listeners[type] ??= []).push(listener);
        },
        close: () => {},
        send: () => {
          setTimeout(() => {
            emit('message', { data: JSON.stringify({ type: 'auth_ok', ha_version: '2026.12.1' }) });
            emit('message', { data: JSON.stringify({ type: 'auth_ok', ha_version: '2026.12.1' }) });
          }, 0);
        },
      };
      setTimeout(() => emit('message', { data: JSON.stringify({ type: 'auth_required' }) }), 0);
      return socket;
    };

    const result = await withHomeAssistant(
      { url: 'http://ha.local:8123', token: TOKEN },
      async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 20));
        return 'ok';
      },
      { webSocket: duplicateAuthFactory }
    );
    expect(result).toBe('ok');
    expect(calls).toBe(1);

    const throwingSendFactory: WebSocketFactory = () => {
      const listeners: Record<string, ((event?: any) => void)[]> = {};
      const emit = (type: string, event?: unknown) => listeners[type]?.forEach((l) => l(event));
      const socket: WebSocketLike = {
        addEventListener: (type, listener) => {
          (listeners[type] ??= []).push(listener);
        },
        close: () => {},
        send: () => {
          throw new Error('socket dead');
        },
      };
      setTimeout(() => emit('message', { data: JSON.stringify({ type: 'auth_required' }) }), 0);
      return socket;
    };
    await expect(
      withHomeAssistant({ url: 'http://ha.local:8123', token: TOKEN }, async () => 'never', {
        webSocket: throwingSendFactory,
      })
    ).rejects.toMatchObject({ code: 'HA_UNREACHABLE' });

    const seenCommands: string[] = [];
    const SWITCH = 'e'.repeat(32);
    const DSK = '58159-12345-23456-34567-45678-56789-01234-12345';
    const commands: Commands = {
      'config/device_registry/list': [
        {
          id: SWITCH,
          name: 'Hall switch',
          name_by_user: null,
          manufacturer: 'Zooz',
          model: 'ZEN71',
          area_id: null,
          entry_type: null,
          disabled_by: null,
          identifiers: [
            ['mqtt', 'some-topic'],
            ['zwave_js', '3612158797-8'],
          ],
        },
      ],
      'config/area_registry/list': [],
      'auth/current_user': () => {
        seenCommands.push('auth/current_user');
        return { id: 'u1', is_admin: true };
      },
      'config_entries/get': [{ entry_id: 'e1', domain: 'zwave_js', state: 'loaded' }],
      'zwave_js/get_provisioning_entries': () => {
        seenCommands.push('zwave_js/get_provisioning_entries');
        return [{ dsk: DSK, device_id: SWITCH }];
      },
    };

    const ctx = server(fakeHomeAssistant('ok', commands).factory, { autoJsonMirror: true });
    await call(ctx, 'PUT', BASE, { url: 'http://ha.local:8123', token: TOKEN });

    // POST /test skips SmartStart queries.
    const testRes = await call(ctx, 'POST', `${BASE}/test`, {});
    expect(testRes).toEqual({ status: 200, body: { version: '2026.12.1', deviceCount: 1 } });
    expect(seenCommands).toEqual([]);

    // GET /devices checks all identifiers and reads SmartStart for multi-identifier zwave_js devices.
    const devRes = await call(ctx, 'GET', `${BASE}/devices`);
    expect(devRes.status).toBe(200);
    expect(devRes.body.devices[0]).toMatchObject({ id: SWITCH, integration: 'zwave_js', zwaveDsk: DSK });
    expect(seenCommands).toEqual(['auth/current_user', 'zwave_js/get_provisioning_entries']);

    // POST /ignored schedules vault.json mirror.
    await call(ctx, 'POST', `${BASE}/ignored`, { add: [SWITCH] });
    await vi.waitFor(
      () => {
        expect(fs.existsSync(ctx.config.mirrorPath)).toBe(true);
        const mirror = JSON.parse(fs.readFileSync(ctx.config.mirrorPath, 'utf8'));
        expect(mirror.homeAssistantIgnored).toEqual([SWITCH]);
      },
      { timeout: 2000, interval: 25 }
    );
  });
});
