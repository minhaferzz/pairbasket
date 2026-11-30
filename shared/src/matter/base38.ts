/**
 * Matter Base38 encoding/decoding (Matter Core Specification 5.1.3.2).
 */

export const BASE38_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-.';
const RADIX = 38;

const CHAR_TO_VALUE = new Map<string, number>();
for (let i = 0; i < BASE38_ALPHABET.length; i++) {
  CHAR_TO_VALUE.set(BASE38_ALPHABET[i], i);
}

const CHARS_NEEDED_FOR_BYTES: Record<number, number> = {
  1: 2,
  2: 4,
  3: 5,
};

const BYTES_FOR_REMAINDER_CHARS: Record<number, number> = {
  0: 0,
  2: 1,
  4: 2,
  5: 3,
};

/**
 * Encodes a byte array into a Matter Base38 string.
 */
export function encodeBase38(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const chunkLen = Math.min(3, bytes.length - i);
    let value = 0;
    for (let j = 0; j < chunkLen; j++) {
      value |= bytes[i + j] << (8 * j);
    }
    const charsCount = CHARS_NEEDED_FOR_BYTES[chunkLen];
    for (let k = 0; k < charsCount; k++) {
      out += BASE38_ALPHABET[value % RADIX];
      value = Math.floor(value / RADIX);
    }
  }
  return out;
}

/**
 * Decodes a Matter Base38 string into raw bytes.
 */
export function decodeBase38(encoded: string): Uint8Array {
  if (encoded.length === 0) {
    throw new Error('Base38 payload cannot be empty');
  }

  const out: number[] = [];
  for (let i = 0; i < encoded.length; i += 5) {
    const remaining = encoded.length - i;
    const chunkChars = Math.min(5, remaining);
    const byteCount = BYTES_FOR_REMAINDER_CHARS[chunkChars];
    if (byteCount === undefined || byteCount === 0) {
      throw new Error(`Invalid Base38 remainder length (${chunkChars})`);
    }

    let value = 0;
    let multiplier = 1;
    for (let j = 0; j < chunkChars; j++) {
      const ch = encoded[i + j];
      const digit = CHAR_TO_VALUE.get(ch);
      if (digit === undefined) {
        throw new Error(`Invalid Base38 character '${ch}' at index ${i + j}`);
      }
      value += digit * multiplier;
      multiplier *= RADIX;
    }

    const maxAllowed = 1 << (8 * byteCount);
    if (value >= maxAllowed) {
      throw new Error(`Base38 chunk overflow at index ${i}`);
    }

    for (let b = 0; b < byteCount; b++) {
      out.push((value >>> (8 * b)) & 0xff);
    }
  }

  return new Uint8Array(out);
}
