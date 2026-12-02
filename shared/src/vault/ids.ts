/** Fills `n` random bytes. Node's crypto, the browser's, or expo-crypto on the phone. */
export type RandomBytes = (n: number) => Uint8Array;

/**
 * A UUIDv7: 48 bits of milliseconds, then random bits, so ids sort by creation time.
 * The server and phone both create ids this way, so a device made offline keeps its id.
 */
export function uuidv7(randomBytes: RandomBytes, now = Date.now()): string {
  const bytes = randomBytes(16);
  let t = BigInt(now);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(t & 0xffn);
    t >>= 8n;
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
