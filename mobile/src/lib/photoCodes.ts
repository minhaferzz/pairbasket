import { parsePairingInput, type Protocol } from '@mattervault/shared';

export interface PhotoCode {
  /** The QR's text, to check and save as if it had been scanned live. */
  payload: string;
  protocol: Protocol;
  /** The code as printed, to tell several codes in one photo apart. */
  manualCode: string;
}

/**
 * The pairing codes among the QR codes found in a photo. A box often carries other QR codes
 * too (a product page, a manual), and a photo can hold the same sticker twice, or a device's
 * Matter and HomeKit stickers side by side; those are left for the person to choose from.
 * Codes that aren't pairing codes are dropped, and each code appears once, in photo order.
 */
export function pairingCodesIn(qrTexts: string[]): PhotoCode[] {
  const found: PhotoCode[] = [];
  const seen = new Set<string>();
  for (const text of qrTexts) {
    const payload = text.trim();
    if (!payload || seen.has(payload)) continue;
    seen.add(payload);
    try {
      const parsed = parsePairingInput(payload);
      found.push({ payload, protocol: parsed.protocol, manualCode: parsed.manualCode });
    } catch {
      // not a pairing code
    }
  }
  return found;
}
