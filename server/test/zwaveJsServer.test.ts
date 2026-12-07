import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { WebSocketFactory, WebSocketLike } from '../src/services/webSocketClient.js';
import {
  ZWAVE_JS_SERVER_MAX_SCHEMA,
  ZWaveJsServerError,
  readZWaveJsServerEntries,
  withZWaveJsServer,
} from '../src/services/zwaveJsServer.js';

/** `controller.get_provisioning_entries` as Z-Wave JS UI 11.27.3 answered it (server 3.13.0). */
const ENTRIES = [
  {
    dsk: '18234-50219-33781-04456-29903-61127-08845-52390',
    securityClasses: [1],
    name: 'Front door lock',
    location: 'Entry',
    protocol: 0,
    status: 1,
    requestedSecurityClasses: [2, 1, 0, 7],
  },
  {
    dsk: '40001-11111-22222-33333-44444-55555-00666-07777',
    securityClasses: [],
    name: '',
    location: '',
    protocol: 0,
    status: 1,
    requestedSecurityClasses: [2, 1, 0, 7],
  },
];

const VERSION = {
  type: 'version',
  homeId: 2119630849,
  driverVersion: '15.34.0',
  serverVersion: '3.13.0',
  minSchemaVersion: 0,
  maxSchemaVersion: 53,
};

type Behaviour = 'ok' | 'unreachable' | 'silent' | 'other' | 'notReady' | 'closes' | 'stalls' | 'noInitialize';

/**
 * A stand-in for a Z-Wave JS server. `behaviour` makes it fail in the ways it can; `version`
 * changes its version message; `answers` answers commands differently: a function is given the
 * message sent, and `undefined` is an unknown command.
 */
function fakeServer(
  behaviour: Behaviour = 'ok',
  options: { version?: Record<string, unknown>; answers?: Record<string, unknown> } = {}
) {
  const opened: string[] = [];
  const sent: Record<string, any>[] = [];
  const answers: Record<string, unknown> = {
    initialize: {},
    'controller.get_provisioning_entries': { entries: ENTRIES },
    ...options.answers,
  };
  const factory: WebSocketFactory = (url) => {
    opened.push(url);
    const listeners: Record<string, ((event?: any) => void)[]> = {};
    const emit = (type: string, event?: unknown) => listeners[type]?.forEach((l) => l(event));
    const reply = (message: unknown) =>
      setTimeout(() => emit('message', { data: typeof message === 'string' ? message : JSON.stringify(message) }), 0);
    const socket: WebSocketLike = {
      addEventListener: (type: string, listener: (event?: any) => void) => {
        (listeners[type] ??= []).push(listener);
      },
      close: () => {},
      send: (data) => {
        const message = JSON.parse(data);
        sent.push(message);
        if (behaviour === 'stalls' && message.command !== 'initialize') return;
        if (behaviour === 'noInitialize' && message.command === 'initialize') {
          return reply({
            type: 'result',
            messageId: message.messageId,
            success: false,
            errorCode: 'unknown_command',
          });
        }
        const answer = message.command === 'set_api_schema' ? {} : answers[message.command];
        const result = typeof answer === 'function' ? answer(message) : answer;
        reply(
          result === undefined
            ? { type: 'result', messageId: message.messageId, success: false, errorCode: 'unknown_command' }
            : { type: 'result', messageId: message.messageId, success: true, result }
        );
      },
    };
    setTimeout(() => {
      if (behaviour === 'unreachable') emit('error');
      else if (behaviour === 'notReady') emit('close', { code: 1013 });
      else if (behaviour === 'closes') emit('close', { code: 1000 });
      // Something else listening: it answers, but not as a Z-Wave JS server does.
      else if (behaviour === 'other') emit('message', { data: 'SSH-2.0-OpenSSH_9.6 internal-host' });
      else if (behaviour !== 'silent') {
        emit('message', { data: JSON.stringify({ ...VERSION, ...options.version }) });
        // An event before anything is asked: ignored.
        emit('message', { data: JSON.stringify({ type: 'event', event: { source: 'controller' } }) });
      }
    }, 0);
    return socket;
  };
  return { factory, opened, sent, commands: () => sent.map((m) => m.command) };
}

const URL = 'ws://zwave.local:3000';

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('Expected a failure');
    },
    (err: unknown) => {
      expect(err).toBeInstanceOf(ZWaveJsServerError);
      const e = err as ZWaveJsServerError;
      return { code: e.code, message: e.message };
    }
  );

describe('Reading the SmartStart list from a Z-Wave JS server', () => {
  it('agrees on a schema, reads the list, and maps it to the file import’s shape', async () => {
    const server = fakeServer();
    const read = await readZWaveJsServerEntries(URL, { webSocket: server.factory });
    expect(server.opened).toEqual([URL]);
    expect(read).toEqual({
      serverVersion: '3.13.0',
      driverVersion: '15.34.0',
      entries: [
        { dsk: '18234-50219-33781-04456-29903-61127-08845-52390', name: 'Front door lock', location: 'Entry' },
        // Z-Wave JS UI sends "" for no name or location.
        { dsk: '40001-11111-22222-33333-44444-55555-00666-07777' },
      ],
    });
    expect(server.sent[0]).toMatchObject({ command: 'initialize', schemaVersion: 53 });
  });

  it('sends only the handshake and read commands', async () => {
    const server = fakeServer();
    await readZWaveJsServerEntries(URL, { webSocket: server.factory });
    expect(server.commands()).toEqual(['initialize', 'controller.get_provisioning_entries']);

    // And refuses anything else, even when asked.
    const other = fakeServer();
    const refused = await failure(
      withZWaveJsServer(URL, ({ call }) => call('controller.provision_smart_start_node', { entry: {} }), {
        webSocket: other.factory,
      })
    );
    expect(refused.code).toBe('ZWJS_ERROR');
    expect(other.commands()).toEqual(['initialize']);
  });

  it('drops entries without a usable DSK, and fields it doesn’t use', async () => {
    const server = fakeServer('ok', {
      answers: {
        'controller.get_provisioning_entries': {
          entries: [
            { dsk: '  00042-65535-00000-12345-54321-09876-11223-34455 ', manufacturerId: 881, productId: 7, nodeId: 4 },
            { dsk: 12345 },
            { name: 'No DSK' },
            { dsk: '1'.repeat(101) },
            null,
            'text',
            { dsk: '51234-00001-00002-00003-00004-00005-00006-00007', manufacturer: 'Zooz', label: 'ZEN71', name: 7 },
          ],
        },
      },
    });
    const { entries } = await readZWaveJsServerEntries(URL, { webSocket: server.factory });
    expect(entries).toEqual([
      { dsk: '00042-65535-00000-12345-54321-09876-11223-34455' },
      { dsk: '51234-00001-00002-00003-00004-00005-00006-00007', manufacturer: 'Zooz', label: 'ZEN71' },
    ]);
  });

  it('asks for the newest schema both know, and refuses a server too old for the list', async () => {
    const older = fakeServer('ok', { version: { maxSchemaVersion: 20 } });
    await readZWaveJsServerEntries(URL, { webSocket: older.factory });
    expect(older.sent[0]).toMatchObject({ command: 'initialize', schemaVersion: 20 });

    const newer = fakeServer('ok', { version: { maxSchemaVersion: 99 } });
    await readZWaveJsServerEntries(URL, { webSocket: newer.factory });
    expect(newer.sent[0]).toMatchObject({ schemaVersion: ZWAVE_JS_SERVER_MAX_SCHEMA });

    const tooOld = fakeServer('ok', { version: { maxSchemaVersion: 10, serverVersion: '1.0.0' } });
    expect(await failure(readZWaveJsServerEntries(URL, { webSocket: tooOld.factory }))).toMatchObject({
      code: 'ZWJS_TOO_OLD',
      message: expect.stringContaining('1.0.0'),
    });
    expect(tooOld.sent).toEqual([]);

    // A server that no longer speaks schemas as old as PairBasket's newest.
    const moved = fakeServer('ok', { version: { minSchemaVersion: 60, maxSchemaVersion: 70, serverVersion: '9.0.0' } });
    expect(await failure(readZWaveJsServerEntries(URL, { webSocket: moved.factory }))).toMatchObject({
      code: 'ZWJS_ERROR',
      message: expect.stringContaining('Update PairBasket'),
    });
  });

  it('refuses a SmartStart list larger than the import limit', async () => {
    const entries = Array.from({ length: 5001 }, () => ({
      dsk: '18234-50219-33781-04456-29903-61127-08845-52390',
    }));
    const server = fakeServer('ok', { answers: { 'controller.get_provisioning_entries': { entries } } });
    expect((await failure(readZWaveJsServerEntries(URL, { webSocket: server.factory }))).code).toBe('ZWJS_ERROR');
  });

  it('falls back to set_api_schema on a server without initialize', async () => {
    const server = fakeServer('noInitialize');
    const { entries } = await readZWaveJsServerEntries(URL, { webSocket: server.factory });
    expect(entries).toHaveLength(2);
    expect(server.commands()).toEqual(['initialize', 'set_api_schema', 'controller.get_provisioning_entries']);
  });

  it('says Z-Wave JS is still starting on close code 1013', async () => {
    const server = fakeServer('notReady');
    expect(await failure(readZWaveJsServerEntries(URL, { webSocket: server.factory }))).toEqual({
      code: 'ZWJS_NOT_READY',
      message: 'Z-Wave JS is still starting. Try again in a minute.',
    });
  });

  it('gives one answer for anything that isn’t a Z-Wave JS server, so it can’t map the network', async () => {
    const answers = await Promise.all(
      (['unreachable', 'silent', 'other', 'closes'] as const).map((behaviour) =>
        failure(readZWaveJsServerEntries(URL, { webSocket: fakeServer(behaviour).factory, timeoutMs: 50 }))
      )
    );
    // A JSON answer that isn't a version message, too.
    const json: WebSocketFactory = () => {
      let onMessage: ((event: { data: unknown }) => void) | undefined;
      setTimeout(() => onMessage?.({ data: JSON.stringify({ type: 'auth_required' }) }), 0);
      return {
        send: () => {},
        close: () => {},
        addEventListener: (type: string, listener: any) => {
          if (type === 'message') onMessage = listener;
        },
      } as WebSocketLike;
    };
    answers.push(await failure(readZWaveJsServerEntries(URL, { webSocket: json })));
    const throws: WebSocketFactory = () => {
      throw new Error('Invalid URL');
    };
    answers.push(await failure(readZWaveJsServerEntries(URL, { webSocket: throws })));

    expect(new Set(answers.map((a) => a.code))).toEqual(new Set(['ZWJS_UNREACHABLE']));
    expect(new Set(answers.map((a) => a.message)).size).toBe(1);
    expect(answers[0]!.message).toContain('WS Server');
  });

  it('says so when a Z-Wave JS server stops answering', async () => {
    const server = fakeServer('stalls');
    expect(await failure(readZWaveJsServerEntries(URL, { webSocket: server.factory, timeoutMs: 50 }))).toMatchObject({
      code: 'ZWJS_TIMEOUT',
    });
  });

  it('passes on the server’s reason when a command fails, cut short', async () => {
    const server = fakeServer('ok', {
      answers: { 'controller.get_provisioning_entries': undefined },
    });
    expect(await failure(readZWaveJsServerEntries(URL, { webSocket: server.factory }))).toMatchObject({
      code: 'ZWJS_ERROR',
      message: 'Z-Wave JS couldn’t do that: unknown_command.',
    });

    const long = 'x'.repeat(500);
    const wordy: WebSocketFactory = (url) => {
      const socket = fakeServer().factory(url);
      const send = socket.send.bind(socket);
      let onMessage: ((event: { data: unknown }) => void) | undefined;
      return {
        ...socket,
        addEventListener: (type: string, listener: any) => {
          if (type === 'message') onMessage = listener;
          socket.addEventListener(type as any, listener);
        },
        send: (data: string) => {
          const message = JSON.parse(data);
          if (message.command === 'initialize') return send(data);
          setTimeout(
            () =>
              onMessage?.({
                data: JSON.stringify({
                  type: 'result',
                  messageId: message.messageId,
                  success: false,
                  errorCode: 'zwave_error',
                  message: long,
                }),
              }),
            0
          );
        },
      } as WebSocketLike;
    };
    const cut = await failure(readZWaveJsServerEntries(URL, { webSocket: wordy }));
    expect(cut.message).toBe(`Z-Wave JS couldn’t do that: ${'x'.repeat(200)}.`);
  });

  it('refuses a list that isn’t in the expected shape, or is too big', async () => {
    const bare = fakeServer('ok', { answers: { 'controller.get_provisioning_entries': ENTRIES } });
    expect((await failure(readZWaveJsServerEntries(URL, { webSocket: bare.factory }))).code).toBe('ZWJS_ERROR');

    const huge = fakeServer('ok', {
      answers: {
        'controller.get_provisioning_entries': { entries: [{ dsk: 'x', name: 'y'.repeat(5 * 1024 * 1024) }] },
      },
    });
    expect(await failure(readZWaveJsServerEntries(URL, { webSocket: huge.factory }))).toMatchObject({
      code: 'ZWJS_ERROR',
      message: expect.stringContaining('more than PairBasket reads'),
    });
  });
});

const tempDirs: string[] = [];
const contexts: ServerContext[] = [];

function server(webSocket: WebSocketFactory, overrides: Parameters<typeof loadConfig>[0] = {}): ServerContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-zwjs-'));
  tempDirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({
      dataDir: dir,
      dclLookupEnabled: false,
      autoJsonMirror: false,
      webDistDir: path.join(dir, 'none'),
      ...overrides,
    }),
    { zwaveJsServerWebSocket: webSocket }
  );
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length) contexts.pop()!.close();
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

async function call(
  ctx: ServerContext,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {}
) {
  const res = await ctx.app.request(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

const BASE = '/api/v1/integrations/zwave-js-server';

describe('The Z-Wave JS server routes', () => {
  it('saves the address as its origin, shows it in settings, and forgets it', async () => {
    const ctx = server(fakeServer().factory);
    expect((await call(ctx, 'GET', '/api/v1/settings')).body.zwaveJsServer).toEqual({ url: null });

    expect(await call(ctx, 'PUT', BASE, { url: 'http://192.168.1.10' })).toEqual({
      status: 200,
      body: { url: 'ws://192.168.1.10:3000' },
    });
    expect((await call(ctx, 'GET', '/api/v1/settings')).body.zwaveJsServer).toEqual({
      url: 'ws://192.168.1.10:3000',
    });
    expect((await call(ctx, 'PUT', BASE, { url: 'ftp://192.168.1.10' })).status).toBe(400);

    expect(await call(ctx, 'DELETE', BASE)).toEqual({ status: 200, body: { url: null } });
    expect((await call(ctx, 'GET', '/api/v1/settings')).body.zwaveJsServer).toEqual({ url: null });
  });

  it('reads the list from the address sent, or the saved one, without saving it', async () => {
    const fake = fakeServer();
    const ctx = server(fake.factory);
    expect(await call(ctx, 'POST', `${BASE}/entries`, {})).toMatchObject({
      status: 400,
      body: { error: { code: 'ZWJS_NOT_SET_UP' } },
    });

    const typed = await call(ctx, 'POST', `${BASE}/entries`, { url: 'zwave.local' });
    expect(typed).toMatchObject({
      status: 200,
      body: { url: 'ws://zwave.local:3000', serverVersion: '3.13.0', driverVersion: '15.34.0' },
    });
    expect(typed.body.entries).toHaveLength(2);
    expect((await call(ctx, 'GET', '/api/v1/settings')).body.zwaveJsServer).toEqual({ url: null });

    await call(ctx, 'PUT', BASE, { url: 'ws://saved.local:3000' });
    expect((await call(ctx, 'POST', `${BASE}/entries`, {})).body.url).toBe('ws://saved.local:3000');
    expect(fake.opened).toEqual(['ws://zwave.local:3000', 'ws://saved.local:3000']);
  });

  it('answers a failure with its code and message', async () => {
    const ctx = server(fakeServer('notReady').factory);
    expect(await call(ctx, 'POST', `${BASE}/entries`, { url: 'zwave.local' })).toEqual({
      status: 502,
      body: { error: { code: 'ZWJS_NOT_READY', message: 'Z-Wave JS is still starting. Try again in a minute.' } },
    });
  });

  it('counts new SmartStart entries for the dashboard from a saved copy, read again when needed', async () => {
    const fake = fakeServer();
    const ctx = server(fake.factory);
    const SUMMARY = `${BASE}/summary`;
    expect((await call(ctx, 'GET', SUMMARY)).body).toEqual({
      connected: false,
      newEntries: null,
      fetchedAt: null,
      problem: null,
    });
    expect(fake.opened).toEqual([]);

    await call(ctx, 'PUT', BASE, { url: 'zwave.local' });
    const first = await call(ctx, 'GET', SUMMARY);
    expect(first.body).toMatchObject({ connected: true, newEntries: 2, fetchedAt: expect.any(String) });
    // The saved copy answers again, without connecting.
    expect((await call(ctx, 'GET', SUMMARY)).body.newEntries).toBe(2);
    expect(fake.opened).toHaveLength(1);

    // An import, a delete or a restore counts again from the same copy.
    const imported = await call(ctx, 'POST', '/api/v1/import/zwave-js-ui?dryRun=false', [ENTRIES[0]]);
    expect(imported.body.added).toBe(1);
    expect((await call(ctx, 'GET', SUMMARY)).body.newEntries).toBe(1);
    const devices = await call(ctx, 'GET', '/api/v1/devices');
    await call(ctx, 'DELETE', `/api/v1/devices/${devices.body[0].id}`);
    // Back from Trash counts as new.
    expect((await call(ctx, 'GET', SUMMARY)).body.newEntries).toBe(2);
    expect(fake.opened).toHaveLength(1);

    // Reading the saved address's list reads it live, and keeps it.
    expect((await call(ctx, 'POST', `${BASE}/entries`, {})).status).toBe(200);
    expect(fake.opened).toHaveLength(2);
    await call(ctx, 'GET', SUMMARY);
    expect(fake.opened).toHaveLength(2);

    // Another address's list isn't kept.
    await call(ctx, 'POST', `${BASE}/entries`, { url: 'other.local' });
    expect(fake.opened).toHaveLength(3);
    await call(ctx, 'GET', SUMMARY);
    expect(fake.opened).toHaveLength(3);

    // A new address, or none, starts again.
    await call(ctx, 'PUT', BASE, { url: 'zwave2.local' });
    await call(ctx, 'GET', SUMMARY);
    expect(fake.opened.at(-1)).toBe('ws://zwave2.local:3000');
    await call(ctx, 'DELETE', BASE);
    expect((await call(ctx, 'GET', SUMMARY)).body).toEqual({
      connected: false,
      newEntries: null,
      fetchedAt: null,
      problem: null,
    });
  });

  it('answers the summary without a count when the list can’t be read', async () => {
    const ctx = server(fakeServer('unreachable').factory);
    await call(ctx, 'PUT', BASE, { url: 'zwave.local' });
    expect(await call(ctx, 'GET', `${BASE}/summary`)).toEqual({
      status: 200,
      body: {
        connected: true,
        newEntries: null,
        fetchedAt: null,
        problem: { code: 'ZWJS_UNREACHABLE', message: expect.any(String) },
      },
    });
  });

  it('says in the summary why the saved address can’t be read, until a read works', async () => {
    const ok = fakeServer();
    const down = fakeServer('unreachable');
    let current = ok;
    const ctx = server((url) => current.factory(url));
    const SUMMARY = `${BASE}/summary`;
    await call(ctx, 'PUT', BASE, { url: 'zwave.local' });
    expect((await call(ctx, 'GET', SUMMARY)).body).toMatchObject({ newEntries: 2, problem: null });

    current = down;
    // Another address failing says nothing about the saved one.
    expect((await call(ctx, 'POST', `${BASE}/entries`, { url: 'other.local' })).status).toBe(502);
    expect((await call(ctx, 'GET', SUMMARY)).body.problem).toBeNull();

    expect((await call(ctx, 'POST', `${BASE}/entries`, {})).status).toBe(502);
    // The saved copy still counts, and the summary says the last read failed.
    expect((await call(ctx, 'GET', SUMMARY)).body).toMatchObject({
      newEntries: 2,
      problem: { code: 'ZWJS_UNREACHABLE' },
    });

    current = ok;
    expect((await call(ctx, 'POST', `${BASE}/entries`, {})).status).toBe(200);
    expect((await call(ctx, 'GET', SUMMARY)).body.problem).toBeNull();

    // Saving the address again starts afresh.
    current = down;
    await call(ctx, 'POST', `${BASE}/entries`, {});
    await call(ctx, 'PUT', BASE, { url: 'zwave.local' });
    current = ok;
    expect((await call(ctx, 'GET', SUMMARY)).body.problem).toBeNull();
  });

  it('lets a phone read the summary, which holds no codes', async () => {
    const mainKey = 'main-key-0123456789abcdefghij';
    const ctx = server(fakeServer().factory, { authMode: 'apikey', apiKey: mainKey });
    const main = { Authorization: `Bearer ${mainKey}` };
    await call(ctx, 'PUT', BASE, { url: 'zwave.local' }, main);
    const made = await call(ctx, 'POST', '/api/v1/auth/devices', { name: 'Phone' }, main);
    const summary = await call(ctx, 'GET', `${BASE}/summary`, undefined, {
      Authorization: `Bearer ${made.body.token}`,
    });
    expect(summary).toMatchObject({ status: 200, body: { connected: true, newEntries: 2 } });
    expect(JSON.stringify(summary.body)).not.toContain('18234');
  });

  it('limits connections: past 20 a minute, 429 without connecting', async () => {
    const fake = fakeServer();
    const ctx = server(fake.factory);
    const answers = [];
    for (let i = 0; i < 21; i++)
      answers.push((await call(ctx, 'POST', `${BASE}/entries`, { url: 'zwave.local' })).status);
    expect(answers.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(answers[20]).toBe(429);
    expect(fake.opened).toHaveLength(20);
  });

  it('is set up in the web app only, not with a phone key', async () => {
    const mainKey = 'main-key-0123456789abcdefghij';
    const ctx = server(fakeServer().factory, { authMode: 'apikey', apiKey: mainKey });
    const made = await call(
      ctx,
      'POST',
      '/api/v1/auth/devices',
      { name: 'Phone' },
      { Authorization: `Bearer ${mainKey}` }
    );
    const phone = { Authorization: `Bearer ${made.body.token}` };
    for (const [method, url, body] of [
      ['PUT', BASE, { url: 'zwave.local' }],
      ['DELETE', BASE, undefined],
      ['POST', `${BASE}/entries`, { url: 'zwave.local' }],
    ] as const) {
      expect((await call(ctx, method, url, body, phone)).status).toBe(403);
    }
    // The main key may.
    expect((await call(ctx, 'PUT', BASE, { url: 'zwave.local' }, { Authorization: `Bearer ${mainKey}` })).status).toBe(
      200
    );
  });
});
