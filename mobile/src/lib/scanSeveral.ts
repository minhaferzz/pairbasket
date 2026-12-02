import type { CreateDeviceInput } from './api';
import type { PendingCode, PendingDevice } from './sync';

/**
 * Scan several devices: each sticker is saved the moment it's read, without a name, so a
 * box of devices can be scanned in a row and named later (they show under Incomplete).
 */

/** What a quickly saved device holds: the code, what the server's lookup knows, and the area. */
export interface QuickCode {
  payload: string;
  protocol: PendingCode['protocol'];
  manualCode: string;
  qrPayload: string | null;
  /** The product name from the server's lookup, kept as the model (the name is left for the person). */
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

export const pendingCodeOf = (code: QuickCode): PendingCode => ({
  protocol: code.protocol,
  manualCode: code.manualCode,
  qrPayload: code.qrPayload,
});

const digits = (s: string) => s.replace(/\D/g, '');

/**
 * Whether a device waiting in the offline queue already has this code. The phone's copy of
 * the saved devices catches the rest, but not what was scanned since the server was last
 * reached, so the same sticker scanned twice offline would otherwise be queued twice.
 */
export function inQueue(queue: PendingDevice[], code: Pick<QuickCode, 'protocol' | 'manualCode' | 'qrPayload'>): boolean {
  return queue.some(
    (item) =>
      item.state !== 'invalid' &&
      item.codes.some(
        (c) =>
          c.protocol === code.protocol &&
          ((!!code.qrPayload && c.qrPayload === code.qrPayload) || digits(c.manualCode) === digits(code.manualCode)),
      ),
  );
}

/** The line under the scanner after a sticker is saved. */
export function savedLine(code: Pick<QuickCode, 'manualCode' | 'suggestedName'>, areaName: string | null, queued: boolean): string {
  const what = code.suggestedName || code.manualCode;
  const where = areaName ? ` to ${areaName}` : '';
  return queued
    ? `Saved ${what}${where} on this phone; it syncs when PairBasket can be reached. Next sticker.`
    : `Saved ${what}${where}. Next sticker.`;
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
