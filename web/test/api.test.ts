import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@pairbasket/shared';
import { api, setUnauthorizedHandler } from '../src/lib/api.js';

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function caught(p: Promise<unknown>): Promise<ApiClientError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiClientError);
    return err as ApiClientError;
  }
  throw new Error('expected the request to fail');
}

describe('api client', () => {
  it('returns the parsed body and sends the session cookie', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { purged: 3 }));
    await expect(api.emptyTrash()).resolves.toEqual({ purged: 3 });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/trash');
    expect(init).toMatchObject({ method: 'DELETE', credentials: 'same-origin' });
  });

  it('turns the error envelope into an ApiClientError with status, code, message and details', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(409, {
        error: {
          code: 'DUPLICATE_PAYLOAD',
          message: 'A device with this pairing code already exists',
          details: { existingDeviceId: 'dev-7' },
        },
      })
    );
    const err = await caught(api.createDevice({ codes: [{ payload: '3497-011-2332' }] }));
    expect(err.status).toBe(409);
    expect(err.code).toBe('DUPLICATE_PAYLOAD');
    expect(err.message).toBe('A device with this pairing code already exists');
    expect(err.details).toEqual({ existingDeviceId: 'dev-7' });
  });

  it('falls back to a generic error when the body is not JSON (e.g. a proxy page)', async () => {
    fetchMock.mockResolvedValue(new Response('<html>502 Bad Gateway</html>', { status: 502 }));
    const err = await caught(api.getMeta());
    expect(err.status).toBe(502);
    expect(err.code).toBe('HTTP_ERROR');
    expect(err.message).toBe('Request failed (502)');
  });

  it('keeps the 401 status so the app can show the unlock screen', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Locked' } }));
    const err = await caught(api.listDevices());
    expect(err.status).toBe(401);
  });

  it('a network failure rejects rather than resolving to undefined', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.listAreas()).rejects.toThrow('Failed to fetch');
  });

  it('builds the device-list query string from only the filters given', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(200, []));
    await api.listDevices({ unsorted: true, q: 'lamp & more', areaId: '' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/devices?unsorted=true&q=lamp+%26+more');

    await api.listDevices();
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/v1/devices');
  });

  it('restoreDevices posts the ids and returns restored and conflicts', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { restored: ['a'], conflicts: [{ id: 'b', existingDeviceId: 'c' }] })
    );
    const res = await api.restoreDevices(['a', 'b']);
    expect(res.conflicts).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/trash/restore');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ ids: ['a', 'b'] });
  });
});

describe('api client · signed out and empty answers', () => {
  afterEach(() => setUnauthorizedHandler(null));

  it('tells the app when a request comes back 401, so it can show the unlock screen', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Unlock first' } }));
    expect((await caught(api.listTags())).status).toBe(401);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('doesn’t for a wrong key on the unlock screen itself', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Wrong key' } }));
    await caught(api.unlock('nope'));
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('reads an answer with no body as undefined instead of failing', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(api.emptyTrash()).resolves.toBeUndefined();
  });
});
