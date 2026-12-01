/**
 * HomeKit Accessory Protocol setup codes and setup payloads (`X-HM://` QR codes).
 *
 * A setup code is 8 digits, printed as `XXX-XX-XXX`. The QR code packs the setup code,
 * a few transport flags and the accessory category into one number written in base 36
 * (9 characters), followed by a 4-character setup ID the Home app uses to find the
 * accessory on the network:
 *
 *   bits  0–26  setup code
 *   bits 27–30  flags (bit 28: IP, bit 29: Bluetooth LE)
 *   bits 31–38  accessory category
 *   bits 43–45  payload version
 */

export const HOMEKIT_QR_PREFIX = 'X-HM://';

export class HomeKitParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HomeKitParseError';
  }
}

/** HAP accessory categories, as the Home app names them. */
export const HOMEKIT_CATEGORIES: Readonly<Record<number, string>> = {
  1: 'Other',
  2: 'Bridge',
  3: 'Fan',
  4: 'Garage door opener',
  5: 'Lightbulb',
  6: 'Door lock',
  7: 'Outlet',
  8: 'Switch',
  9: 'Thermostat',
  10: 'Sensor',
  11: 'Security system',
  12: 'Door',
  13: 'Window',
  14: 'Window covering',
  15: 'Programmable switch',
  16: 'Range extender',
  17: 'IP camera',
  18: 'Video doorbell',
  19: 'Air purifier',
  20: 'Heater',
  21: 'Air conditioner',
  22: 'Humidifier',
  23: 'Dehumidifier',
  24: 'Apple TV',
  25: 'HomePod',
  26: 'Speaker',
  27: 'AirPort',
  28: 'Sprinkler',
  29: 'Faucet',
  30: 'Shower head',
  31: 'Television',
  32: 'Remote',
  33: 'Router',
  34: 'Audio receiver',
  35: 'TV set-top box',
  36: 'TV streaming stick',
};

export type HomeKitTransport = 'ip' | 'ble';

export interface DecodedHomeKitQr {
  kind: 'qr';
  qrPayload: string;
  /** Formatted `XXX-XX-XXX`. */
  setupCode: string;
  setupId: string;
  category: number;
  categoryName: string | null;
  flags: number;
  transports: HomeKitTransport[];
  version: number;
}

export interface DecodedHomeKitManual {
  kind: 'manual';
  /** Formatted `XXX-XX-XXX`. */
  setupCode: string;
}

export type DecodedHomeKitPayload = DecodedHomeKitQr | DecodedHomeKitManual;

/** Codes HomeKit itself refuses: repeated digits and the two obvious sequences. */
const DISALLOWED_SETUP_CODES = new Set([
  ...Array.from({ length: 10 }, (_, d) => String(d).repeat(8)),
  '12345678',
  '87654321',
]);

export function isValidHomeKitSetupCode(digits: string): boolean {
  return /^\d{8}$/.test(digits) && !DISALLOWED_SETUP_CODES.has(digits);
}

export function formatHomeKitSetupCode(digits: string): string {
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5, 8)}`;
}

/** Parses a typed 8-digit setup code (`48291357`, `482-91-357`, or with spaces). */
export function parseHomeKitSetupCode(raw: string): DecodedHomeKitManual {
  const digits = raw.replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(digits)) {
    throw new HomeKitParseError('A HomeKit setup code contains only digits, like 482-91-357');
  }
  if (digits.length !== 8) {
    throw new HomeKitParseError(`A HomeKit setup code is 8 digits (got ${digits.length})`);
  }
  if (!isValidHomeKitSetupCode(digits)) {
    throw new HomeKitParseError('HomeKit does not allow this setup code');
  }
  return { kind: 'manual', setupCode: formatHomeKitSetupCode(digits) };
}

/** Parses an `X-HM://` setup payload from a HomeKit QR code. */
export function parseHomeKitQr(raw: string): DecodedHomeKitQr {
  const payload = raw.trim().toUpperCase();
  if (!payload.startsWith(HOMEKIT_QR_PREFIX)) {
    throw new HomeKitParseError('A HomeKit QR code starts with X-HM://');
  }
  const body = payload.slice(HOMEKIT_QR_PREFIX.length);
  if (!/^[0-9A-Z]{13}$/.test(body)) {
    throw new HomeKitParseError('This HomeKit QR code is incomplete or damaged');
  }

  let value = 0n;
  for (const ch of body.slice(0, 9)) value = value * 36n + BigInt(parseInt(ch, 36));
  const setupId = body.slice(9);

  const code = Number(value & 0x7ffffffn);
  const digits = String(code).padStart(8, '0');
  if (code > 99_999_999 || !isValidHomeKitSetupCode(digits)) {
    throw new HomeKitParseError('This HomeKit QR code holds an invalid setup code');
  }
  const flags = Number((value >> 27n) & 0xfn);
  const category = Number((value >> 31n) & 0xffn);
  const transports: HomeKitTransport[] = [];
  if (flags & 0b0010) transports.push('ip');
  if (flags & 0b0100) transports.push('ble');

  return {
    kind: 'qr',
    qrPayload: HOMEKIT_QR_PREFIX + body,
    setupCode: formatHomeKitSetupCode(digits),
    setupId,
    category,
    categoryName: HOMEKIT_CATEGORIES[category] ?? null,
    flags,
    transports,
    version: Number((value >> 43n) & 0x7n),
  };
}

/** Builds an `X-HM://` payload. Used by tests and for round-trip checks. */
export function encodeHomeKitQr(params: {
  setupCode: string;
  setupId: string;
  category: number;
  flags?: number;
}): string {
  const digits = params.setupCode.replace(/\D/g, '');
  if (!isValidHomeKitSetupCode(digits)) throw new HomeKitParseError('Invalid setup code');
  if (!/^[0-9A-Z]{4}$/.test(params.setupId)) throw new HomeKitParseError('Setup ID is 4 characters, 0-9 or A-Z');
  const value =
    BigInt(Number(digits)) |
    (BigInt((params.flags ?? 0b0010) & 0xf) << 27n) |
    (BigInt(params.category & 0xff) << 31n);
  return HOMEKIT_QR_PREFIX + value.toString(36).toUpperCase().padStart(9, '0') + params.setupId;
}
