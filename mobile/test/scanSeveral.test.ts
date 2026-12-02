import { describe, expect, it, vi } from 'vitest';

import {
  onIncompleteReview,
  quickSaveInput,
  requestIncompleteReview,
  savedLine,
  type QuickCode,
} from '../src/lib/scanSeveral';

const matter: QuickCode = {
  payload: 'MT:Y.K9042C00KA0648G00',
  protocol: 'matter',
  manualCode: '3497-011-2332',
  qrPayload: 'MT:Y.K9042C00KA0648G00',
  suggestedName: 'Smart Plug Mini',
  manufacturer: 'Acme',
  serialNumber: 'SN-1',
};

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

describe('savedLine', () => {
  it('names the product, or the code, and the area', () => {
    expect(savedLine(matter, 'Kitchen')).toBe('Saved Smart Plug Mini to Kitchen. Next sticker.');
    expect(savedLine({ ...matter, suggestedName: null }, null)).toBe('Saved 3497-011-2332. Next sticker.');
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
