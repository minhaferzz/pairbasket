import type { Device } from '@mattervault/shared';
import { describe, expect, it, vi } from 'vitest';

import { ApiClientError, NetworkError } from '../src/lib/api';
import { EMPTY_SNAPSHOT, addToExisting, applyDelta, latestUpdate, pull, push, type PendingDevice } from '../src/lib/sync';

function device(id: string, updatedAt: string, extra: Partial<Device> = {}): Device {
  return {
    id,
    name: id,
    codes: [],
    vendorId: null,
    productId: null,
    categoryId: null,
    areaId: null,
    locationDetail: null,
    manufacturer: null,
    model: null,
    serialNumber: null,
    status: 'active',
    isFavorite: false,
    notes: null,
    stickerImagePath: null,
    deviceImagePath: null,
    purchaseDate: null,
    tags: [],
    createdAt: updatedAt,
    updatedAt,
    deletedAt: null,
    ...extra,
  };
}

function pending(localId: string, payload: string, state: PendingDevice['state'] = 'waiting'): PendingDevice {
  return {
    localId,
    createdAt: '2026-12-01T00:00:00.000Z',
    input: { name: localId, codes: [{ payload }] },
    codes: [{ protocol: 'matter', manualCode: payload, qrPayload: null }],
    state,
  };
}

function api(overrides: Record<string, unknown> = {}) {
  return {
    getMeta: vi.fn(async () => ({ trashRetentionDays: 30 })),
    listDevices: vi.fn(async () => [] as Device[]),
    listAreas: vi.fn(async () => []),
    listCategories: vi.fn(async () => []),
    listTags: vi.fn(async () => []),
    createDevice: vi.fn(),
    addCode: vi.fn(),
    ...overrides,
  } as never;
}

describe('applyDelta', () => {
  it('replaces changed devices, drops trashed ones and keeps the newest first', () => {
    const a = device('a', '2026-12-01T01:00:00Z');
    const b = device('b', '2026-12-01T02:00:00Z');
    const result = applyDelta(
      [a, b],
      [device('a', '2026-12-01T03:00:00Z', { name: 'renamed' }), device('b', '2026-12-01T04:00:00Z', { deletedAt: 'x' })]
    );
    expect(result.map((d) => [d.id, d.name])).toEqual([['a', 'renamed']]);
  });

  it('finds the newest change as the delta cursor', () => {
    expect(latestUpdate([device('a', '2026-12-01T01:00:00Z'), device('b', '2026-12-01T05:00:00Z')])).toBe(
      '2026-12-01T05:00:00Z'
    );
    expect(latestUpdate([])).toBeUndefined();
  });
});

describe('pull', () => {
  it('asks for everything the first time, then only what changed', async () => {
    const a = api({ listDevices: vi.fn(async () => [device('a', '2026-12-01T01:00:00Z')]) });
    const first = await pull(a, EMPTY_SNAPSHOT, new Date('2026-12-01T10:00:00Z'));
    expect((a as { listDevices: ReturnType<typeof vi.fn> }).listDevices).toHaveBeenCalledWith(undefined);
    expect(first.syncedAt).toBe('2026-12-01T10:00:00.000Z');
    await pull(a, first, new Date('2026-12-02T10:00:00Z'));
    expect((a as { listDevices: ReturnType<typeof vi.fn> }).listDevices).toHaveBeenLastCalledWith('2026-12-01T01:00:00Z');
  });

  it('starts over when the copy is older than the server keeps deleted devices', async () => {
    const a = api({ listDevices: vi.fn(async () => [device('b', '2026-12-20T01:00:00Z')]) });
    const old = { ...EMPTY_SNAPSHOT, devices: [device('purged', '2026-11-01T00:00:00Z')], syncedAt: '2026-11-01T00:00:00Z' };
    const result = await pull(a, old, new Date('2026-12-20T10:00:00Z'));
    expect((a as { listDevices: ReturnType<typeof vi.fn> }).listDevices).toHaveBeenCalledWith(undefined);
    expect(result.devices.map((d) => d.id)).toEqual(['b']);
  });
});

describe('push (the offline queue)', () => {
  it('sends waiting devices and takes them off the queue', async () => {
    const created = device('new', '2026-12-01T01:00:00Z');
    const a = api({ createDevice: vi.fn(async () => created) });
    const result = await push(a, [pending('one', '3497-011-2332')]);
    expect(result).toEqual({ queue: [], created: [created], completed: true });
  });

  it('stops at a network failure and keeps the rest for next time', async () => {
    const createDevice = vi
      .fn()
      .mockResolvedValueOnce(device('x', '2026-12-01T01:00:00Z'))
      .mockRejectedValueOnce(new NetworkError());
    const queue = [pending('one', '1'), pending('two', '2'), pending('three', '3')];
    const result = await push(api({ createDevice }), queue);
    expect(result.completed).toBe(false);
    expect(result.queue.map((q) => q.localId)).toEqual(['two', 'three']);
    expect(createDevice).toHaveBeenCalledTimes(2);
  });

  it('marks a code the vault already has as a duplicate instead of saving it twice', async () => {
    const createDevice = vi.fn(async () => {
      throw new ApiClientError(409, 'DUPLICATE_PAYLOAD', 'exists', { existingDeviceId: 'dev-9' });
    });
    const result = await push(api({ createDevice }), [pending('one', '1')]);
    expect(result.queue[0]).toMatchObject({ state: 'duplicate', existingDeviceId: 'dev-9' });
  });

  it('marks other refusals as not saved and moves on', async () => {
    const createDevice = vi
      .fn()
      .mockRejectedValueOnce(new ApiClientError(400, 'INVALID_PAIRING_CODE', 'Bad checksum'))
      .mockResolvedValueOnce(device('ok', '2026-12-01T01:00:00Z'));
    const result = await push(api({ createDevice }), [pending('bad', '1'), pending('good', '2')]);
    expect(result.queue).toEqual([expect.objectContaining({ localId: 'bad', state: 'invalid', message: 'Bad checksum' })]);
    expect(result.created).toHaveLength(1);
  });

  it('leaves items already marked for the person to resolve', async () => {
    const createDevice = vi.fn();
    const result = await push(api({ createDevice }), [pending('dup', '1', 'duplicate')]);
    expect(createDevice).not.toHaveBeenCalled();
    expect(result.queue).toHaveLength(1);
  });
});

describe('addToExisting', () => {
  it('adds the queued codes to the saved device, skipping ones it already has', async () => {
    const saved = device('dev-9', '2026-12-01T01:00:00Z');
    const addCode = vi
      .fn()
      .mockRejectedValueOnce(new ApiClientError(409, 'DUPLICATE_PAYLOAD', 'exists'))
      .mockResolvedValueOnce(saved);
    const item = { ...pending('one', '1'), input: { codes: [{ payload: 'MT:A' }, { payload: 'X-HM://B' }] } };
    expect(await addToExisting(api({ addCode }), item, 'dev-9')).toBe(saved);
    expect(addCode).toHaveBeenCalledTimes(2);
  });
});
