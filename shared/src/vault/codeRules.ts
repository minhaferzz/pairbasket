import {
  PairingCodeError,
  decodeStoredCode,
  parsePairingInput,
  type ParsedPairingCode,
} from '../codes.js';
import type { PairingCode, PairingCodeInput, Protocol } from '../schemas.js';

/** The fields that identify a code: what the live-code unique indexes compare. */
export interface CodeIdentity {
  protocol: Protocol;
  qrPayload: string | null;
  manualCode: string;
}

export interface StoredCodeRow extends CodeIdentity {
  id: string;
  createdAt: string;
}

export function toPairingCode(row: StoredCodeRow): PairingCode {
  const parsed = decodeStoredCode(row.protocol, row.qrPayload, row.manualCode);
  const base = { id: row.id, qrPayload: row.qrPayload, manualCode: row.manualCode, createdAt: row.createdAt };
  // The protocol and its decoded fields always travel together, so narrow on the parse.
  if (parsed?.protocol === 'homekit') return { ...base, protocol: 'homekit', decoded: parsed.decoded };
  if (parsed?.protocol === 'zwave') return { ...base, protocol: 'zwave', decoded: parsed.decoded };
  if (parsed?.protocol === 'matter') return { ...base, protocol: 'matter', decoded: parsed.decoded };
  return { ...base, protocol: row.protocol, decoded: null } as PairingCode;
}

/** `protocol:payload`: a code's QR text, or its digits when it has none. */
export const codeKey = (code: CodeIdentity) => `${code.protocol}:${code.qrPayload ?? code.manualCode}`;

const digits = (s: string) => s.replace(/\D/g, '');

/**
 * Whether two codes are the same code, as the duplicate check sees it: the same protocol and
 * the same QR text, or the same digits. A sticker scanned once and typed once is one code,
 * though only one of the two has QR text.
 */
export function sameCode(a: CodeIdentity, b: CodeIdentity): boolean {
  if (a.protocol !== b.protocol) return false;
  if (a.qrPayload && b.qrPayload) return a.qrPayload === b.qrPayload;
  return digits(a.manualCode) === digits(b.manualCode);
}

export function assertDistinct(codes: CodeIdentity[]): void {
  codes.forEach((code, i) => {
    if (codes.slice(0, i).some((earlier) => sameCode(earlier, code))) {
      throw new PairingCodeError('The same code is listed twice', code.protocol);
    }
  });
}

/**
 * Parses codes sent by a client. Throws PairingCodeError for an unreadable code or for
 * the same code listed twice.
 */
export function parseCodeInputs(inputs: PairingCodeInput[]): ParsedPairingCode[] {
  const parsed = inputs.map((input) => parsePairingInput(input.payload, input.protocol));
  assertDistinct(parsed);
  return parsed;
}

/** Parses a saved code again, for its decoded Matter fields. */
export const reparse = (code: CodeIdentity) => parsePairingInput(code.qrPayload ?? code.manualCode, code.protocol);

/**
 * The Matter vendor/product id and serial number the device inherits from its codes:
 * the first Matter code carrying them wins.
 */
export function matterIdentity(codes: ParsedPairingCode[]): {
  vendorId: number | null;
  productId: number | null;
  serialNumber: string | null;
} {
  for (const code of codes) {
    if (code.protocol !== 'matter') continue;
    const { vendorId, productId, serialNumber } = code.decoded;
    if (vendorId != null && productId != null) {
      return { vendorId, productId, serialNumber: serialNumber ?? null };
    }
  }
  return { vendorId: null, productId: null, serialNumber: null };
}

/**
 * The vendor and product id a new device's codes carry, for a maker and model lookup
 * before saving. Null when there are none, or when a code doesn't parse (saving will
 * then report it).
 */
export function lookupIdsFor(inputs: PairingCodeInput[]): { vendorId: number; productId: number } | null {
  try {
    const { vendorId, productId } = matterIdentity(parseCodeInputs(inputs));
    return vendorId != null && productId != null ? { vendorId, productId } : null;
  } catch (err) {
    if (err instanceof PairingCodeError) return null;
    throw err;
  }
}

const messageOf = (err: unknown) => String((err as { message?: unknown } | null)?.message ?? '');

/** The unique live-code indexes refused a write (a race the checks can't close). */
export const isDuplicateCodeError = (err: unknown) =>
  /UNIQUE constraint failed: pairing_codes\./.test(messageOf(err));

export const isForeignKeyError = (err: unknown) => /FOREIGN KEY constraint failed/.test(messageOf(err));
