import { decodeBase38 } from './base38.js';
import { parseOptionalTlv } from './tlv.js';
import { computeVerhoeff, validateVerhoeff } from './verhoeff.js';

export const MATTER_QR_PREFIX = 'MT:';

const INVALID_PASSCODES = new Set<number>([
  0, 11111111, 22222222, 33333333, 44444444, 55555555, 66666666, 77777777, 88888888, 99999999, 12345678, 87654321,
]);

export interface DecodedMatterQr {
  kind: 'qr';
  qrPayload: string;
  version: number;
  vendorId: number;
  productId: number;
  commissioningFlow: number;
  discoveryCapabilities: number;
  discriminator: number;
  shortDiscriminator: number;
  passcode: number;
  manualCode: string;
  serialNumber?: string;
}

export interface DecodedMatterManual {
  kind: 'manual';
  manualCode: string;
  digits: string;
  isLong: boolean;
  shortDiscriminator: number;
  passcode: number;
  vendorId?: number;
  productId?: number;
}

export type DecodedMatterPayload = DecodedMatterQr | DecodedMatterManual;

export interface ParsedMatterInput {
  inputType: 'qr' | 'manual';
  primary: DecodedMatterPayload;
  all: DecodedMatterPayload[];
}

export class MatterParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MatterParseError';
  }
}

export function isValidPasscode(passcode: number): boolean {
  if (!Number.isInteger(passcode) || passcode < 1 || passcode > 99999998) {
    return false;
  }
  return !INVALID_PASSCODES.has(passcode);
}

/**
 * Unpacks an arbitrary little-endian bit slice (up to 32 bits) from a byte array.
 */
function readBitsLE(bytes: Uint8Array, bitOffset: number, bitLength: number): number {
  let value = 0;
  for (let i = 0; i < bitLength; i++) {
    const absBit = bitOffset + i;
    const byteIndex = absBit >>> 3;
    const bitInByte = absBit & 7;
    const bit = (bytes[byteIndex] >>> bitInByte) & 1;
    if (bit) {
      value |= 1 << i;
    }
  }
  return value >>> 0;
}

/**
 * Formats an 11- or 21-digit Matter manual pairing code with standard hyphens.
 */
export function formatManualCode(digits: string): string {
  if (digits.length === 11) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 7)}-${digits.slice(7, 11)}`;
  }
  if (digits.length === 21) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 7)}-${digits.slice(7, 11)}-${digits.slice(11, 16)}-${digits.slice(16, 21)}`;
  }
  return digits;
}

/**
 * The manual pairing code for a QR payload's values (Matter spec 5.1.4.1). One-way: a manual
 * code can't be turned back into a QR payload, as it lacks the full 12-bit discriminator and
 * the discovery flags.
 *
 * Standard-flow devices get the 11-digit code. Any other commissioning flow gets the 21-digit
 * code with the vendor and product IDs: the spec requires them for the custom flow, so the
 * controller can find the setup steps, and a long code is valid for every flow.
 */
export function deriveManualCodeFromQr(params: {
  discriminator: number;
  passcode: number;
  /** 0 standard, 1 user action required, 2 custom. Omitted: standard. */
  commissioningFlow?: number;
  vendorId?: number;
  productId?: number;
}): string {
  const shortDiscriminator = (params.discriminator >>> 8) & 0x0f;
  const long = (params.commissioningFlow ?? 0) !== 0;
  const chunk1 = (long ? 1 << 2 : 0) | ((shortDiscriminator >>> 2) & 0x03);
  const chunk2 = ((shortDiscriminator & 0x03) << 14) | (params.passcode & 0x3fff);
  const chunk3 = (params.passcode >>> 14) & 0x1fff;

  let body = String(chunk1) + String(chunk2).padStart(5, '0') + String(chunk3).padStart(4, '0');
  if (long) {
    body += String(params.vendorId ?? 0).padStart(5, '0') + String(params.productId ?? 0).padStart(5, '0');
  }
  const fullDigits = body + computeVerhoeff(body);
  return formatManualCode(fullDigits);
}

/**
 * Parses a single Matter QR payload (must start with `MT:`).
 */
export function parseSingleQrPayload(raw: string): DecodedMatterQr {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(MATTER_QR_PREFIX)) {
    throw new MatterParseError('Matter QR payload must start with "MT:"');
  }

  const encoded = trimmed.slice(MATTER_QR_PREFIX.length);
  if (encoded.length < 19) {
    throw new MatterParseError('Matter QR payload is too short (minimum 19 Base38 characters after MT:)');
  }

  let bytes: Uint8Array;
  try {
    bytes = decodeBase38(encoded);
  } catch (err) {
    throw new MatterParseError(err instanceof Error ? err.message : 'Invalid Base38 QR payload');
  }

  if (bytes.length < 11) {
    throw new MatterParseError('Decoded Matter QR payload must be at least 11 bytes');
  }

  const version = readBitsLE(bytes, 0, 3);
  const vendorId = readBitsLE(bytes, 3, 16);
  const productId = readBitsLE(bytes, 19, 16);
  const commissioningFlow = readBitsLE(bytes, 35, 2);
  const discoveryCapabilities = readBitsLE(bytes, 37, 8);
  const discriminator = readBitsLE(bytes, 45, 12);
  const passcode = readBitsLE(bytes, 57, 27);
  const padding = readBitsLE(bytes, 84, 4);

  if (version !== 0) {
    throw new MatterParseError(`Unsupported Matter QR payload version: ${version}`);
  }
  if (padding !== 0) {
    throw new MatterParseError('Invalid non-zero padding bits in Matter QR payload');
  }
  if (!isValidPasscode(passcode)) {
    throw new MatterParseError(`Invalid Matter setup passcode: ${passcode}`);
  }

  const shortDiscriminator = (discriminator >>> 8) & 0x0f;
  const manualCode = deriveManualCodeFromQr({ discriminator, passcode, commissioningFlow, vendorId, productId });
  const tlv = bytes.length > 11 ? parseOptionalTlv(bytes.subarray(11)) : {};

  return {
    kind: 'qr',
    qrPayload: trimmed,
    version,
    vendorId,
    productId,
    commissioningFlow,
    discoveryCapabilities,
    discriminator,
    shortDiscriminator,
    passcode,
    manualCode,
    ...(tlv.serialNumber ? { serialNumber: tlv.serialNumber } : {}),
  };
}

/**
 * Parses one or more `*`-concatenated Matter QR payloads (Matter Spec 5.1.3.3).
 */
export function parseQrPayloads(raw: string): DecodedMatterQr[] {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(MATTER_QR_PREFIX)) {
    throw new MatterParseError('Matter QR payload must start with "MT:"');
  }

  const segments = trimmed.split('*').filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new MatterParseError('Empty Matter QR payload');
  }

  return segments.map((seg, idx) => {
    const normalized = idx === 0 || seg.startsWith(MATTER_QR_PREFIX) ? seg : `${MATTER_QR_PREFIX}${seg}`;
    return parseSingleQrPayload(normalized);
  });
}

/**
 * Parses and validates an 11-digit or 21-digit Matter manual pairing code.
 */
export function parseManualCode(raw: string): DecodedMatterManual {
  const digits = raw.replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(digits)) {
    throw new MatterParseError('Manual pairing code must contain only digits and optional hyphens/spaces');
  }
  if (digits.length !== 11 && digits.length !== 21) {
    throw new MatterParseError(`Manual pairing code must be 11 or 21 digits (got ${digits.length})`);
  }
  if (!validateVerhoeff(digits)) {
    throw new MatterParseError('Invalid manual pairing code checksum (Verhoeff check failed)');
  }

  const chunk1 = Number(digits.slice(0, 1));
  const chunk2 = Number(digits.slice(1, 6));
  const chunk3 = Number(digits.slice(6, 10));

  // The first digit holds three bits (VID/PID flag and two discriminator bits), so 8 and 9 are
  // reserved. The next five hold 16 bits: above 65535, two codes would mean the same passcode.
  if (chunk1 > 7) {
    throw new MatterParseError('Invalid manual pairing code: the first digit must be 0 to 7');
  }
  if (chunk2 > 0xffff) {
    throw new MatterParseError('Invalid manual pairing code: digits 2 to 6 are out of range');
  }

  const hasVidPid = ((chunk1 >>> 2) & 1) === 1;
  const isLong = digits.length === 21;
  if (hasVidPid !== isLong) {
    throw new MatterParseError('Manual pairing code length does not match VID/PID flag');
  }

  const shortDiscriminator = ((chunk1 & 0x03) << 2) | ((chunk2 >>> 14) & 0x03);
  const passcode = (chunk2 & 0x3fff) | (chunk3 << 14);

  if (!isValidPasscode(passcode)) {
    throw new MatterParseError(`Invalid Matter setup passcode: ${passcode}`);
  }

  const result: DecodedMatterManual = {
    kind: 'manual',
    manualCode: formatManualCode(digits),
    digits,
    isLong,
    shortDiscriminator,
    passcode,
  };

  if (isLong) {
    const vendorId = Number(digits.slice(10, 15));
    const productId = Number(digits.slice(15, 20));
    if (vendorId > 0xffff || productId > 0xffff) {
      throw new MatterParseError('Manual pairing code VID/PID out of 16-bit range');
    }
    result.vendorId = vendorId;
    result.productId = productId;
  }

  return result;
}

/**
 * Unified parser accepting either a Matter QR payload (`MT:...` or `*`-concatenated)
 * or an 11/21-digit manual setup code.
 */
export function parseMatterInput(raw: string): ParsedMatterInput {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new MatterParseError('Matter payload cannot be empty');
  }

  if (trimmed.toUpperCase().startsWith(MATTER_QR_PREFIX)) {
    // Preserve exact case of Base38 payload after prefix, normalize prefix to uppercase MT:
    const normalized = MATTER_QR_PREFIX + trimmed.slice(MATTER_QR_PREFIX.length);
    const decodedList = parseQrPayloads(normalized);
    return {
      inputType: 'qr',
      primary: decodedList[0],
      all: decodedList,
    };
  }

  const manual = parseManualCode(trimmed);
  return {
    inputType: 'manual',
    primary: manual,
    all: [manual],
  };
}
