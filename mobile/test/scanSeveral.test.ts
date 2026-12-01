import { describe, expect, it, vi } from 'vitest';

import {
  inQueue,
  onIncompleteReview,
  quickSaveInput,
  requestIncompleteReview,
  savedLine,
  type QuickCode,
} from '../src/lib/scanSeveral';
import type { PendingDevice } from '../src/lib/sync';

const matter: QuickCode = {
  payload: 'MT:Y.K9042C00KA0648G00',
  protocol: 'matter',
  manualCode: '3497-011-2332',
  qrPayload: 'MT:Y.K9042C00KA0648G00',
  suggestedName: 'Smart Plug Mini',
  manufacturer: 'Acme',
  serialNumber: 'SN-1',
};

const queued = (over: Partial<PendingDevice> = {}): PendingDevice => ({
  localId: 'local-1',
  createdAt: '2026-12-01T00:00:00.000Z',
  input: { codes: [{ payload: matter.payload }] },
  codes: [{ protocol: 'matter', manualCode: '3497-011-2332', qrPayload: matter.payload }],
  state: 'waiting',
  ...over,
});

describe('quickSaveInput', () => {
  it('leaves the name empty so the device shows under Incomplete, and keeps the lookup as maker and model', () => {
    expect(quickSaveInput(matter, 'area-kitchen')).toEqual({
      codes: [{ payload: matter.payload, protocol: 'matter' }],
      manufacturer: 'Acme',
      model: 'Smart Plug Mini',
      serialNumber: 'SN-1',
      areaId: 'area-kitchen',
    });
    expect(quickSaveInput(matter, null)).not.toHaveProperty('name');
    expect(quickSaveInput(matter, null).areaId).toBeNull();
  });
});

describe('inQueue', () => {
  it('finds a code already waiting to sync, by QR payload or by the digits of the manual code', () => {
    expect(inQueue([queued()], matter)).toBe(true);
    expect(inQueue([queued()], { protocol: 'matter', manualCode: '34970112332', qrPayload: null })).toBe(true);
  });

  it('ignores other codes, other protocols, and items the server refused', () => {
    expect(inQueue([queued()], { protocol: 'matter', manualCode: '2015-123-4567', qrPayload: null })).toBe(false);
    expect(inQueue([queued()], { protocol: 'homekit', manualCode: '3497-011-2332', qrPayload: null })).toBe(false);
    expect(inQueue([queued({ state: 'invalid' })], matter)).toBe(false);
    expect(inQueue([], matter)).toBe(false);
  });
});

describe('savedLine', () => {
  it('names the product, or the code, and the area', () => {
    expect(savedLine(matter, 'Kitchen', false)).toBe('Saved Smart Plug Mini to Kitchen. Next sticker.');
    expect(savedLine({ ...matter, suggestedName: null }, null, false)).toBe('Saved 3497-011-2332. Next sticker.');
  });

  it('says when it only went to the phone', () => {
    expect(savedLine(matter, null, true)).toBe(
      'Saved Smart Plug Mini on this phone; it syncs when PairBasket can be reached. Next sticker.',
    );
  });
});

describe('Review', () => {
  it('reaches a device list that is listening', () => {
    const listener = vi.fn();
    const stop = onIncompleteReview(listener);
    requestIncompleteReview();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    requestIncompleteReview();
    expect(listener).toHaveBeenCalledTimes(1);
    // That request had no listener, so it waits for the next one; clear it.
    onIncompleteReview(() => undefined)();
  });

  it('is kept for a list that starts listening later, and handed over once', () => {
    requestIncompleteReview();
    const late = vi.fn();
    const stop = onIncompleteReview(late);
    expect(late).toHaveBeenCalledTimes(1);
    stop();
    const later = vi.fn();
    onIncompleteReview(later)();
    expect(later).not.toHaveBeenCalled();
  });
});
