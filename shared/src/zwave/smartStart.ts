import { sha1 } from './sha1.js';

/**
 * Z-Wave S2 Device Specific Keys (DSK) and SmartStart / S2 provisioning QR codes.
 *
 * The DSK is 16 bytes, printed as 8 groups of 5 digits. Its first group is the PIN a
 * controller asks for while adding a device with S2 security.
 *
 * The QR code is all digits:
 *   "90"               lead-in
 *   2 digits           version: 00 = S2 only, 01 = SmartStart
 *   5 digits           checksum: the first 2 bytes of SHA-1 over everything after it
 *   3 digits           requested security keys (bit mask)
 *   40 digits          the DSK
 *   then TLV blocks    2-digit type (id << 1 | critical), 2-digit length, value
 * Type 0 (product type) and type 1 (product id) are required.
 */

export class ZWaveParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZWaveParseError';
  }
}

export type ZWaveSecurityClass = 's2Unauthenticated' | 's2Authenticated' | 's2AccessControl' | 's0Legacy';

const SECURITY_BITS: [number, ZWaveSecurityClass][] = [
  [0, 's2Unauthenticated'],
  [1, 's2Authenticated'],
  [2, 's2AccessControl'],
  [7, 's0Legacy'],
];

export interface DecodedZWaveQr {
  kind: 'qr';
  qrPayload: string;
  version: 's2' | 'smartstart';
  /** Formatted as 8 dash-separated groups of 5 digits. */
  dsk: string;
  pin: string;
  securityClasses: ZWaveSecurityClass[];
  genericDeviceClass: number;
  specificDeviceClass: number;
  installerIconType: number;
  manufacturerId: number;
  productType: number;
  productId: number;
  applicationVersion: string;
}

export interface DecodedZWaveManual {
  kind: 'manual';
  dsk: string;
  pin: string;
}

export type DecodedZWavePayload = DecodedZWaveQr | DecodedZWaveManual;

const QR_MIN_LENGTH = 52;

function readDsk(digits: string): { dsk: string; pin: string } {
  const groups: string[] = [];
  for (let i = 0; i < 8; i++) {
    const group = digits.slice(i * 5, i * 5 + 5);
    if (Number(group) > 0xffff) {
      throw new ZWaveParseError('Each group of a Z-Wave DSK is at most 65535');
    }
    groups.push(group);
  }
  return { dsk: groups.join('-'), pin: groups[0]! };
}

/** Parses a typed DSK: 40 digits, with or without dashes or spaces. */
export function parseZWaveDsk(raw: string): DecodedZWaveManual {
  const digits = raw.replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(digits)) {
    throw new ZWaveParseError('A Z-Wave DSK contains only digits');
  }
  if (digits.length === 5) {
    throw new ZWaveParseError(
      'That looks like the 5-digit PIN. Type the full 40-digit DSK from the label; the PIN is its first 5 digits'
    );
  }
  if (digits.length !== 40) {
    throw new ZWaveParseError(`A Z-Wave DSK is 40 digits (got ${digits.length})`);
  }
  return { kind: 'manual', ...readDsk(digits) };
}

export function zwaveQrChecksum(qr: string): number {
  const hash = sha1(new TextEncoder().encode(qr.slice(9)));
  return (hash[0]! << 8) | hash[1]!;
}

export function looksLikeZWaveQr(raw: string): boolean {
  const s = raw.trim();
  return s.startsWith('90') && s.length >= QR_MIN_LENGTH && /^\d+$/.test(s);
}

/** Parses a Z-Wave SmartStart or S2 provisioning QR code. */
export function parseZWaveQr(raw: string): DecodedZWaveQr {
  const qr = raw.trim();
  if (!/^\d+$/.test(qr) || !qr.startsWith('90')) {
    throw new ZWaveParseError('A Z-Wave QR code is all digits and starts with 90');
  }
  if (qr.length < QR_MIN_LENGTH) {
    throw new ZWaveParseError('This Z-Wave QR code is too short');
  }
  const versionNum = Number(qr.slice(2, 4));
  if (versionNum > 1) {
    throw new ZWaveParseError(`Unsupported Z-Wave QR code version ${versionNum}`);
  }
  if (Number(qr.slice(4, 9)) !== zwaveQrChecksum(qr)) {
    throw new ZWaveParseError('This Z-Wave QR code failed its checksum; scan it again');
  }

  const keys = Number(qr.slice(9, 12));
  const securityClasses = SECURITY_BITS.filter(([bit]) => keys & (1 << bit)).map(([, c]) => c);
  const { dsk, pin } = readDsk(qr.slice(12, 52));

  let productType: { generic: number; specific: number; icon: number } | null = null;
  let productId: { manufacturer: number; type: number; id: number; version: number } | null = null;
  let offset = 52;
  while (offset < qr.length) {
    if (offset + 4 > qr.length) throw new ZWaveParseError('This Z-Wave QR code is damaged');
    const type = Number(qr.slice(offset, offset + 2)) >> 1;
    const length = Number(qr.slice(offset + 2, offset + 4));
    const value = qr.slice(offset + 4, offset + 4 + length);
    if (value.length !== length) throw new ZWaveParseError('This Z-Wave QR code is damaged');
    offset += 4 + length;
    const u16 = (at: number) => Number(value.slice(at, at + 5));
    if (type === 0 && length >= 10) {
      const classes = u16(0);
      productType = { generic: classes >> 8, specific: classes & 0xff, icon: u16(5) };
    } else if (type === 1 && length >= 20) {
      productId = { manufacturer: u16(0), type: u16(5), id: u16(10), version: u16(15) };
    }
  }
  if (!productType || !productId) {
    throw new ZWaveParseError('This Z-Wave QR code is missing its product information');
  }

  return {
    kind: 'qr',
    qrPayload: qr,
    version: versionNum === 1 ? 'smartstart' : 's2',
    dsk,
    pin,
    securityClasses,
    genericDeviceClass: productType.generic,
    specificDeviceClass: productType.specific,
    installerIconType: productType.icon,
    manufacturerId: productId.manufacturer,
    productType: productId.type,
    productId: productId.id,
    applicationVersion: `${productId.version >> 8}.${productId.version & 0xff}`,
  };
}

/** Builds a provisioning QR code. Used by tests. */
export function encodeZWaveQr(params: {
  dsk: string;
  smartStart?: boolean;
  securityClasses?: ZWaveSecurityClass[];
  genericDeviceClass?: number;
  specificDeviceClass?: number;
  installerIconType?: number;
  manufacturerId: number;
  productType: number;
  productId: number;
  applicationVersion?: [number, number];
}): string {
  const p5 = (n: number) => String(n).padStart(5, '0');
  const dskDigits = params.dsk.replace(/\D/g, '');
  const keys = (params.securityClasses ?? ['s2Authenticated']).reduce(
    (mask, c) => mask | (1 << SECURITY_BITS.find(([, name]) => name === c)![0]),
    0
  );
  const [major, minor] = params.applicationVersion ?? [1, 0];
  const productTypeValue =
    p5(((params.genericDeviceClass ?? 0x10) << 8) | (params.specificDeviceClass ?? 0x01)) +
    p5(params.installerIconType ?? 0x0600);
  const productIdValue =
    p5(params.manufacturerId) + p5(params.productType) + p5(params.productId) + p5((major << 8) | minor);
  const rest =
    String(keys).padStart(3, '0') +
    dskDigits +
    '00' +
    String(productTypeValue.length).padStart(2, '0') +
    productTypeValue +
    '02' +
    String(productIdValue.length).padStart(2, '0') +
    productIdValue;
  const head = '90' + (params.smartStart === false ? '00' : '01');
  const withoutChecksum = head + '00000' + rest;
  return head + p5(zwaveQrChecksum(withoutChecksum)) + rest;
}
