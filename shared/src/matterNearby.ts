import type { Device } from './allSchemas.js';

/**
 * Telling which saved Matter code belongs to a device in pairing mode nearby, from what it
 * advertises over Bluetooth. The setup passcode is never advertised; the discriminator, vendor
 * id and product id are, and the saved QR payload holds the same three.
 *
 * The advertisement is the service data on Matter's 16-bit service UUID 0xFFF6 (Matter Core
 * Specification, commissionable node discovery over BLE; `ChipBLEDeviceIdentificationInfo` in
 * the SDK's `src/ble/CHIPBleServiceData.h`): 8 bytes, little-endian.
 */

/** Matter's BLE service, as the 16-bit UUID and in full. */
export const MATTER_BLE_SERVICE_UUID = 'fff6';
export const MATTER_BLE_SERVICE_UUID_FULL = '0000fff6-0000-1000-8000-00805f9b34fb';

export interface MatterAdvertisement {
  /** 12 bits, the same as in the device's QR payload. */
  discriminator: number;
  /** 0 when the device doesn't say. */
  vendorId: number;
  /** 0 when the device doesn't say. */
  productId: number;
  advertisementVersion: number;
}

/** The commissionable opcode: the device is in pairing mode. Anything else isn't for pairing. */
const OPCODE_COMMISSIONABLE = 0x00;

/**
 * Reads the 0xFFF6 service data, or null when it isn't a Matter device ready to pair (too short,
 * or another opcode). Extra bytes after the 8 are ignored, for later versions of the format.
 */
export function parseMatterAdvertisement(data: Uint8Array): MatterAdvertisement | null {
  if (data.length < 7 || data[0] !== OPCODE_COMMISSIONABLE) return null;
  const word = data[1]! | (data[2]! << 8);
  return {
    discriminator: word & 0x0fff,
    advertisementVersion: (word >>> 12) & 0x0f,
    vendorId: data[3]! | (data[4]! << 8),
    productId: data[5]! | (data[6]! << 8),
  };
}

/** Base64 (how React Native's Bluetooth libraries hand over service data) to bytes. */
export function bytesFromBase64(base64: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    value = (value << 6) | alphabet.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

/**
 * How sure a match is:
 * - `exact`: the full discriminator, and the vendor and product where both sides know them. A
 *   QR payload carries all three, so this is the device, barring two of 4096 discriminators
 *   being the same.
 * - `likely`: only the top 4 bits of the discriminator agree, which is all an 11-digit manual
 *   code holds. One device in 16, so it narrows the list rather than settling it.
 */
export type MatterNearbyMatchKind = 'exact' | 'likely';

export interface MatterNearbyMatch {
  device: Device;
  /** The id of the Matter code that matched. */
  codeId: string;
  kind: MatterNearbyMatchKind;
}

/** A vendor or product id agrees when either side doesn't know it (0 or missing). */
const sameId = (advertised: number, saved: number | undefined) => !advertised || !saved || advertised === saved;

/**
 * The saved devices whose Matter codes fit the advertisement, sure ones first. A device in the
 * Trash isn't passed in. A code saved without its decoded fields can't be matched.
 */
export function matchMatterAdvertisement(
  advertisement: MatterAdvertisement,
  devices: readonly Device[]
): MatterNearbyMatch[] {
  const short = (advertisement.discriminator >>> 8) & 0x0f;
  const matches: MatterNearbyMatch[] = [];
  for (const device of devices) {
    let best: MatterNearbyMatch | null = null;
    for (const code of device.codes) {
      if (code.protocol !== 'matter' || !code.decoded) continue;
      const d = code.decoded;
      if (!sameId(advertisement.vendorId, d.vendorId) || !sameId(advertisement.productId, d.productId)) continue;
      const kind: MatterNearbyMatchKind | null =
        d.discriminator !== undefined
          ? d.discriminator === advertisement.discriminator
            ? 'exact'
            : null
          : d.shortDiscriminator === short
            ? 'likely'
            : null;
      if (kind && (!best || (kind === 'exact' && best.kind !== 'exact'))) best = { device, codeId: code.id, kind };
    }
    if (best) matches.push(best);
  }
  return matches.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'exact' ? -1 : 1));
}
