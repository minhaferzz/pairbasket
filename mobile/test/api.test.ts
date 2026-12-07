import { ApiClientError } from '@pairbasket/shared';
import { describe, expect, it, vi } from 'vitest';

import {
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
    const fetchImpl = vi.fn(async () => new Response('{"tombstones":[]}', { status: 200 }));
    await createApi(connection, fetchImpl as never).syncPull(42, 500);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://192.168.1.20:8484/api/v1/sync/pull?since=42&limit=500');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret');
  });

  it('turns server errors into ApiClientError with their details', async () => {
    const body = { error: { code: 'VALIDATION_ERROR', message: 'Not a backup', details: { issues: 1 } } };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(body), { status: 400 }));
    const err = await createApi(connection, fetchImpl as never)
      .importBundle({}, { dryRun: true, strategy: 'skip' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', details: { issues: 1 } });
  });

  it('turns an unreachable server into NetworkError', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Network request failed');
    });
    await expect(createApi(connection, fetchImpl as never).getMeta()).rejects.toBeInstanceOf(NetworkError);
  });

  it('refuses plain http to a public address upfront and on redirects', async () => {
    expect(() => createApi({ serverUrl: 'http://vault.example.com', apiKey: 'k' })).toThrow(/https/);
    const redirected = { ok: true, status: 200, url: 'http://vault.example.com/api/v1/meta' } as Response;
    const fetchImpl = vi.fn(async () => redirected);
    await expect(
      createApi({ serverUrl: 'https://vault.example.com', apiKey: 'k' }, fetchImpl as never).getMeta()
    ).rejects.toThrow(/https/);
  });
});

describe('requests the app sends', () => {
  const connection = { serverUrl: 'http://192.168.1.20:8484', apiKey: 'secret' };
  const call = async (run: (api: ReturnType<typeof createApi>) => Promise<unknown>, response: unknown) => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(response), { status: 200 }));
    const result = await run(createApi(connection, fetchImpl as never));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    return {
      result,
      path: url.replace(connection.serverUrl, ''),
      method: init.method,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
  };

  it('pushes the phone’s changes, as a preview when asked', async () => {
    const ops = [{ opId: 'o1', kind: 'tag', op: 'delete', id: 't1' }] as never;
    expect(await call((api) => api.syncPush({ clientId: 'c', ops }), { results: [] })).toMatchObject({
      path: '/api/v1/sync/push',
      method: 'POST',
      body: { clientId: 'c', ops },
    });
    expect(await call((api) => api.syncPush({ clientId: 'c', ops }, true), { results: [] })).toMatchObject({
      path: '/api/v1/sync/push?dryRun=true',
    });
  });

  it('asks for a phone key, and revokes one', async () => {
    expect(await call((api) => api.createPhoneKey('Pixel'), { id: 'k', token: 'pbd.k.s' })).toMatchObject({
      path: '/api/v1/auth/devices',
      method: 'POST',
      body: { name: 'Pixel' },
      result: { token: 'pbd.k.s' },
    });
    expect(await call((api) => api.revokePhoneKey('k/1'), { ok: true })).toMatchObject({
      path: '/api/v1/auth/devices/k%2F1',
      method: 'DELETE',
    });
  });

  it('restores a backup with its options in the query', async () => {
    expect(
      await call((api) => api.importBundle({ devices: [] }, { dryRun: false, strategy: 'overwrite' }), {})
    ).toMatchObject({ path: '/api/v1/import?dryRun=false&strategy=overwrite', body: { devices: [] } });
  });

  it('reads the Z-Wave JS server summary for the dashboard strip', async () => {
    const summary = { connected: true, newEntries: 2, fetchedAt: '2026-12-07T12:00:00.000Z', problem: null };
    expect(await call((api) => api.getZWaveJsServerSummary(), summary)).toMatchObject({
      path: '/api/v1/integrations/zwave-js-server/summary',
      result: summary,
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
