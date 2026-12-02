import { describe, expect, it, vi } from 'vitest';

import {
  ApiClientError,
  NetworkError,
  assertSafeConnection,
  createApi,
  isPrivateHost,
  normalizeServerUrl,
  parseConnectionLink,
  parseConnectionQr,
} from '../src/lib/api';

describe('connection QR', () => {
  it('reads the web app’s QR', () => {
    expect(parseConnectionQr('{"serverUrl":"http://192.168.1.20:8484/","apiKey":" k1 "}')).toEqual({
      serverUrl: 'http://192.168.1.20:8484',
      apiKey: 'k1',
      awayUrl: null,
    });
  });

  it('rejects anything else, such as a pairing code', () => {
    expect(parseConnectionQr('MT:Y.K9042C00KA0648G00')).toBeNull();
    expect(parseConnectionQr('{"serverUrl":"http://x"}')).toBeNull();
    expect(parseConnectionQr('{"serverUrl":"http://x","apiKey":"  "}')).toBeNull();
  });

  it('accepts typed addresses with or without a scheme', () => {
    expect(normalizeServerUrl('192.168.1.20:8484')).toBe('http://192.168.1.20:8484');
    expect(normalizeServerUrl(' https://vault.example.com/app ')).toBe('https://vault.example.com');
  });
});

describe('plain HTTP only at home', () => {
  it.each([
    '192.168.1.20',
    '10.0.0.5',
    '172.20.1.1',
    '100.101.102.103',
    'tower',
    'nas.local',
    'localhost',
    'fd00::1',
    'tower.tail1234.ts.net',
  ])('%s is local', (host) => expect(isPrivateHost(host)).toBe(true));
  it.each(['8.8.8.8', '172.32.0.1', 'vault.example.com', '2001:db8::1'])('%s is not', (host) =>
    expect(isPrivateHost(host)).toBe(false)
  );

  it('refuses http:// to a public address but allows https://', () => {
    expect(() => assertSafeConnection({ serverUrl: 'http://vault.example.com', apiKey: 'k' })).toThrow(/https/);
    expect(() => assertSafeConnection({ serverUrl: 'https://vault.example.com', apiKey: 'k' })).not.toThrow();
    expect(() => assertSafeConnection({ serverUrl: 'http://192.168.1.20:8484', apiKey: 'k' })).not.toThrow();
  });
});

describe('createApi', () => {
  const connection = { serverUrl: 'http://192.168.1.20:8484', apiKey: 'secret' };

  it('sends the key as a Bearer token', async () => {
    const fetchImpl = vi.fn(async () => new Response('[]', { status: 200 }));
    await createApi(connection, fetchImpl as never).listDevices('2026-12-01T00:00:00Z');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://192.168.1.20:8484/api/v1/devices?updatedSince=2026-12-01T00%3A00%3A00Z');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret');
  });

  it('turns server errors into ApiClientError with their details', async () => {
    const body = { error: { code: 'DUPLICATE_PAYLOAD', message: 'exists', details: { existingDeviceId: 'd1' } } };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(body), { status: 409 }));
    const err = await createApi(connection, fetchImpl as never)
      .createDevice({ codes: [{ payload: 'MT:A' }] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ status: 409, code: 'DUPLICATE_PAYLOAD', details: { existingDeviceId: 'd1' } });
  });

  it('turns an unreachable server into NetworkError', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Network request failed');
    });
    await expect(createApi(connection, fetchImpl as never).getMeta()).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('bulk requests', () => {
  const connection = { serverUrl: 'http://192.168.1.20:8484', apiKey: 'secret' };
  const call = async (run: (api: ReturnType<typeof createApi>) => Promise<unknown>, response: unknown) => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(response), { status: 200 }));
    const result = await run(createApi(connection, fetchImpl as never));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    return {
      result,
      path: url.replace(connection.serverUrl, ''),
      method: init.method,
      body: JSON.parse(String(init.body)),
    };
  };

  it('sends only the fields being changed, with the ids', async () => {
    const sent = await call((api) => api.bulkUpdateDevices(['a', 'b'], { areaId: null, addTags: ['Thread'] }), {
      updated: 2,
    });
    expect(sent).toMatchObject({ path: '/api/v1/devices/bulk', method: 'POST', result: { updated: 2 } });
    expect(sent.body).toEqual({ ids: ['a', 'b'], areaId: null, addTags: ['Thread'] });
  });

  it('moves devices to Trash, restores them, and merges', async () => {
    expect(await call((api) => api.bulkDeleteDevices(['a']), { deleted: 1 })).toMatchObject({
      path: '/api/v1/devices/bulk-delete',
      body: { ids: ['a'] },
    });
    expect(await call((api) => api.restoreDevices(['a']), { restored: ['a'], conflicts: [] })).toMatchObject({
      path: '/api/v1/trash/restore',
      body: { ids: ['a'] },
    });
    expect(await call((api) => api.mergeDevices('a', ['b', 'c']), { id: 'a' })).toMatchObject({
      path: '/api/v1/devices/merge',
      body: { targetId: 'a', sourceIds: ['b', 'c'] },
    });
  });
});

describe('parseConnectionLink', () => {
  const code = 'pbp.0190-abc.s3cr3t_-x';

  it('reads the address and pairing code from a connect link', () => {
    expect(parseConnectionLink({ server: 'http://192.168.1.20:8484/', code })).toEqual({
      serverUrl: 'http://192.168.1.20:8484',
      apiKey: code,
      awayUrl: null,
    });
  });

  it('takes only a pairing code, never a key, and only an http(s) address', () => {
    expect(parseConnectionLink({ server: 'http://192.168.1.20:8484', code: 'main-api-key' })).toBeNull();
    expect(parseConnectionLink({ server: 'http://192.168.1.20:8484', code: 'pbd.0190-abc.secret' })).toBeNull();
    expect(parseConnectionLink({ server: 'javascript:alert(1)', code })).toBeNull();
    expect(parseConnectionLink({ server: '192.168.1.20:8484', code })).toBeNull();
    expect(parseConnectionLink({ server: ['http://a'], code })).toBeNull();
    expect(parseConnectionLink({})).toBeNull();
  });
});
