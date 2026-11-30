/**
 * Minimal Matter TLV reader for optional QR payload extensions (Matter Spec Appendix A).
 * Extracts optional context-specific Tag 0 (Serial Number) when present.
 */

export interface MatterTlvResult {
  serialNumber?: string;
}

const TAG_CONTROL_MASK = 0xe0;
const ELEMENT_TYPE_MASK = 0x1f;

function readUintLE(bytes: Uint8Array, offset: number, size: number): number {
  let val = 0;
  for (let i = 0; i < size; i++) {
    val += bytes[offset + i] * 2 ** (8 * i);
  }
  return val;
}

/**
 * Parses optional TLV bytes trailing the fixed 11-byte Matter QR payload.
 * Fails gracefully without throwing on unknown/vendor-specific tags.
 */
export function parseOptionalTlv(bytes: Uint8Array): MatterTlvResult {
  if (bytes.length === 0) {
    return {};
  }

  let offset = 0;
  const result: MatterTlvResult = {};

  // Optional outer anonymous Structure (0x15)
  if (bytes[0] === 0x15) {
    offset = 1;
  }

  while (offset < bytes.length) {
    const control = bytes[offset++];
    const elementType = control & ELEMENT_TYPE_MASK;
    const tagControl = control & TAG_CONTROL_MASK;

    // End of Container
    if (elementType === 0x18) {
      break;
    }

    const tagBytes =
      tagControl === 0x00
        ? 0
        : tagControl === 0x20
          ? 1
          : tagControl === 0x40 || tagControl === 0x80
            ? 2
            : tagControl === 0x60 || tagControl === 0xa0
              ? 4
              : tagControl === 0xc0
                ? 6
                : 8;

    if (offset + tagBytes > bytes.length) break;
    const isContextTag = tagControl === 0x20;
    const tagNum = isContextTag ? bytes[offset] : -1;
    offset += tagBytes;

    // Value payload depending on element type
    switch (elementType) {
      case 0x00: // Signed int 1B
      case 0x04: // Unsigned int 1B
        if (offset + 1 > bytes.length) return result;
        if (isContextTag && tagNum === 0 && elementType === 0x04) {
          result.serialNumber = String(bytes[offset]);
        }
        offset += 1;
        break;
      case 0x01: // Signed int 2B
      case 0x05: // Unsigned int 2B
        if (offset + 2 > bytes.length) return result;
        if (isContextTag && tagNum === 0 && elementType === 0x05) {
          result.serialNumber = String(readUintLE(bytes, offset, 2));
        }
        offset += 2;
        break;
      case 0x02: // Signed int 4B
      case 0x06: // Unsigned int 4B
        if (offset + 4 > bytes.length) return result;
        if (isContextTag && tagNum === 0 && elementType === 0x06) {
          result.serialNumber = String(readUintLE(bytes, offset, 4));
        }
        offset += 4;
        break;
      case 0x03: // Signed int 8B
      case 0x07: // Unsigned int 8B
        if (offset + 8 > bytes.length) return result;
        offset += 8;
        break;
      case 0x08: // Boolean false
      case 0x09: // Boolean true
      case 0x14: // Null
        break;
      case 0x0a: // Float 4B
        if (offset + 4 > bytes.length) return result;
        offset += 4;
        break;
      case 0x0b: // Float 8B
        if (offset + 8 > bytes.length) return result;
        offset += 8;
        break;
      case 0x0c: // UTF-8 String, 1-byte len
      case 0x10: // Byte String, 1-byte len
        if (offset + 1 > bytes.length) return result;
        {
          const len = bytes[offset++];
          if (offset + len > bytes.length) return result;
          if (isContextTag && tagNum === 0 && elementType === 0x0c) {
            result.serialNumber = new TextDecoder().decode(bytes.subarray(offset, offset + len));
          }
          offset += len;
        }
        break;
      case 0x0d: // UTF-8 String, 2-byte len
      case 0x11: // Byte String, 2-byte len
        if (offset + 2 > bytes.length) return result;
        {
          const len = readUintLE(bytes, offset, 2);
          offset += 2;
          if (offset + len > bytes.length) return result;
          if (isContextTag && tagNum === 0 && elementType === 0x0d) {
            result.serialNumber = new TextDecoder().decode(bytes.subarray(offset, offset + len));
          }
          offset += len;
        }
        break;
      case 0x15: // Structure
      case 0x16: // Array
      case 0x17: // List
        // Skip nested containers conservatively by stopping if encountered at top level
        return result;
      default:
        return result;
    }
  }

  return result;
}
