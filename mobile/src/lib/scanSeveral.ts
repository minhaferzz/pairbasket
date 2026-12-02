import type { Protocol } from '@pairbasket/shared';

import type { CreateDeviceInput } from './api';

/**
 * Scan several devices: each sticker is saved the moment it's read, without a name, so a
 * box of devices can be scanned in a row and named later (they show under Incomplete).
 */

/** What a quickly saved device holds: the code, what the maker and model lookup knows, and the area. */
export interface QuickCode {
  payload: string;
  protocol: Protocol;
  manualCode: string;
  qrPayload: string | null;
  /** The product name from the lookup, kept as the model (the name is left for the person). */
  suggestedName: string | null;
  manufacturer: string | null;
  serialNumber: string | null;
}

export function quickSaveInput(code: QuickCode, areaId: string | null): CreateDeviceInput {
  return {
    codes: [{ payload: code.payload, protocol: code.protocol }],
    manufacturer: code.manufacturer,
    model: code.suggestedName,
    serialNumber: code.serialNumber,
    areaId,
  };
}

/** The line under the scanner after a sticker is saved. */
export function savedLine(code: Pick<QuickCode, 'manualCode' | 'suggestedName'>, areaName: string | null): string {
  const what = code.suggestedName || code.manualCode;
  const where = areaName ? ` to ${areaName}` : '';
  return `Saved ${what}${where}. Next sticker.`;
}

/**
 * "Review" on the Scan tab opens the device list showing Incomplete, where the devices just
 * saved wait for names. The list may not be mounted yet, so a request made before it listens
 * is kept and handed over when it does.
 */
const reviewListeners = new Set<() => void>();
let reviewPending = false;

export function requestIncompleteReview(): void {
  if (reviewListeners.size) for (const listener of reviewListeners) listener();
  else reviewPending = true;
}

/** The device list listens while it's mounted. Returns the unsubscribe. */
export function onIncompleteReview(listener: () => void): () => void {
  reviewListeners.add(listener);
  if (reviewPending) {
    reviewPending = false;
    listener();
  }
  return () => {
    reviewListeners.delete(listener);
  };
}
