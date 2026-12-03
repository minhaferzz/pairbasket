import { describe, expect, it } from 'vitest';
import {
  deriveManualCodeFromQr,
  isValidPasscode,
  MatterParseError,
  parseManualCode,
  parseMatterInput,
  parseQrPayloads,
  parseSingleQrPayload,
} from '../src/index.js';
import { computeVerhoeff, validateVerhoeff } from '../src/matter/verhoeff.js';
import { decodeBase38, encodeBase38 } from '../src/matter/base38.js';
import { parseOptionalTlv } from '../src/matter/tlv.js';

describe('Verhoeff check digits', () => {
  it('computes and validates canonical Matter manual code check digit', () => {
    expect(computeVerhoeff('3497011233')).toBe('2');
    expect(validateVerhoeff('34970112332')).toBe(true);
    expect(validateVerhoeff('34970112333')).toBe(false);
    expect(validateVerhoeff('34970112432')).toBe(false);
  });
});

describe('Base38 encoding & decoding', () => {
  it('round-trips arbitrary byte buffers', () => {
    const samples = [
      new Uint8Array([0x42]),
      new Uint8Array([0x12, 0xab]),
      new Uint8Array([0x88, 0xff, 0x07]),
      new Uint8Array([0x88, 0xff, 0x07, 0x00, 0x44, 0x00, 0x10, 0x48, 0x90, 0x68, 0x02]),
    ];
    for (const buf of samples) {
      const encoded = encodeBase38(buf);
      expect(decodeBase38(encoded)).toEqual(buf);
    }
  });

  it('rejects invalid Base38 characters and remainder lengths', () => {
    expect(() => decodeBase38('')).toThrow();
    expect(() => decodeBase38('ABC')).toThrow();
    expect(() => decodeBase38('A_BCD')).toThrow();
  });
});

describe('Matter QR & Manual Code parsing', () => {
  const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
  const CHIP_MANUAL = '3497-011-2332';

  it('decodes canonical CHIP SDK test vector MT:Y.K9042C00KA0648G00', () => {
    const decoded = parseSingleQrPayload(CHIP_QR);
    expect(decoded.version).toBe(0);
    expect(decoded.vendorId).toBe(0xfff1); // 65521
    expect(decoded.productId).toBe(0x8000); // 32768
    expect(decoded.commissioningFlow).toBe(0);
    expect(decoded.discoveryCapabilities).toBe(2); // BLE
    expect(decoded.discriminator).toBe(3840);
    expect(decoded.shortDiscriminator).toBe(15);
    expect(decoded.passcode).toBe(20202021);
    expect(decoded.manualCode).toBe(CHIP_MANUAL);
  });

  it('parses and formats 11-digit manual code', () => {
    const manual = parseManualCode(CHIP_MANUAL);
    expect(manual.isLong).toBe(false);
    expect(manual.manualCode).toBe(CHIP_MANUAL);
    expect(manual.shortDiscriminator).toBe(15);
    expect(manual.passcode).toBe(20202021);
    expect(manual.vendorId).toBeUndefined();
  });

  it('parses and formats 21-digit manual code with VID/PID', () => {
    // Short disc 15 -> chunk1 = 4 | (15 >> 2) = 7
    // chunk2 = (3 << 14) | (20202021 & 0x3fff) = 49701
    // chunk3 = 20202021 >> 14 = 1233
    // VID = 65521, PID = 32768
    const body = '74970112336552132768';
    const full = body + computeVerhoeff(body);
    const parsed = parseManualCode(full);
    expect(parsed.isLong).toBe(true);
    expect(parsed.shortDiscriminator).toBe(15);
    expect(parsed.passcode).toBe(20202021);
    expect(parsed.vendorId).toBe(65521);
    expect(parsed.productId).toBe(32768);
    expect(parsed.manualCode).toBe(`7497-011-2336-55213-2768${full.slice(-1)}`);
  });

  it('rejects mutated check digits and invalid passcodes', () => {
    expect(() => parseManualCode('3497-011-2339')).toThrow(MatterParseError);
    expect(() => parseManualCode('12345678901')).toThrow(MatterParseError);

    // Construct a manual code with invalid passcode 12345678
    const badChunk2 = String((3 << 14) | (12345678 & 0x3fff)).padStart(5, '0');
    const badChunk3 = String(12345678 >> 14).padStart(4, '0');
    const badBody = `3${badChunk2}${badChunk3}`;
    const badFull = badBody + computeVerhoeff(badBody);
    expect(() => parseManualCode(badFull)).toThrow(/passcode/i);
  });

  it('extracts optional TLV Tag 0 serial number from QR bytes', () => {
    const baseBytes = decodeBase38(CHIP_QR.slice(3));
    const serial = new TextEncoder().encode('SN12345');
    // Context tag 0 + UTF-8 1B len (0x2c), tag 0 (0x00), len, bytes, EndOfContainer (0x18)
    const tlv = new Uint8Array([0x15, 0x2c, 0x00, serial.length, ...serial, 0x18]);
    const combined = new Uint8Array(baseBytes.length + tlv.length);
    combined.set(baseBytes, 0);
    combined.set(tlv, baseBytes.length);

    const qrWithTlv = `MT:${encodeBase38(combined)}`;
    const decoded = parseSingleQrPayload(qrWithTlv);
    expect(decoded.serialNumber).toBe('SN12345');
    expect(decoded.vendorId).toBe(65521);
    expect(parseOptionalTlv(tlv).serialNumber).toBe('SN12345');
  });

  it('parses *-concatenated multi-payload QR strings', () => {
    const second = encodeBase38(decodeBase38(CHIP_QR.slice(3)));
    const multi = `${CHIP_QR}*${second}`;
    const results = parseQrPayloads(multi);
    expect(results).toHaveLength(2);
    expect(results[0].manualCode).toBe(CHIP_MANUAL);
    expect(results[1].qrPayload).toBe(`MT:${second}`);

    const unified = parseMatterInput(multi);
    expect(unified.inputType).toBe('qr');
    expect(unified.all).toHaveLength(2);
  });

  it('derives manual code one-way cleanly', () => {
    expect(deriveManualCodeFromQr({ discriminator: 3840, passcode: 20202021 })).toBe(CHIP_MANUAL);
  });
});

describe('Matter manual codes: spec limits and long codes', () => {
  /** A manual code from its digits before the check digit. */
  const withCheck = (body: string) => body + computeVerhoeff(body);

  /** A QR payload from its fields, packed least-significant bit first (spec 5.1.3.1). */
  function qrPayload(fields: {
    vendorId: number;
    productId: number;
    flow: number;
    discriminator: number;
    passcode: number;
  }) {
    const bytes = new Uint8Array(11);
    let at = 0;
    const put = (value: number, bits: number) => {
      for (let i = 0; i < bits; i++, at++) if ((value >>> i) & 1) bytes[at >> 3] |= 1 << (at & 7);
    };
    put(0, 3);
    put(fields.vendorId, 16);
    put(fields.productId, 16);
    put(fields.flow, 2);
    put(0b100, 8); // on-network discovery
    put(fields.discriminator, 12);
    put(fields.passcode, 27);
    put(0, 4);
    return `MT:${encodeBase38(bytes)}`;
  }

  it('rejects a reserved first digit (8 or 9)', () => {
    for (const first of ['8', '9']) {
      expect(() => parseManualCode(withCheck(`${first}49701123`.padEnd(10, '3')))).toThrow(/first digit/);
    }
  });

  it('rejects digits 2 to 6 above 65535, which would alias another passcode', () => {
    // 70000 masked to 16 bits would be 4464: same check digit rules, different meaning.
    expect(() => parseManualCode(withCheck('0700001233'))).toThrow(/out of range/);
    expect(parseManualCode(withCheck('0655351233')).isLong).toBe(false);
  });

  it('gives custom-flow devices the 21-digit code with vendor and product', () => {
    const decoded = parseSingleQrPayload(
      qrPayload({ vendorId: 0xfff1, productId: 0x8001, flow: 2, discriminator: 3840, passcode: 20202021 })
    );
    expect(decoded.commissioningFlow).toBe(2);
    const manual = parseManualCode(decoded.manualCode);
    expect(manual).toMatchObject({
      isLong: true,
      vendorId: 0xfff1,
      productId: 0x8001,
      passcode: 20202021,
      shortDiscriminator: 15,
    });
    // A standard-flow device keeps the 11-digit code.
    const standard = parseSingleQrPayload(
      qrPayload({ vendorId: 0xfff1, productId: 0x8001, flow: 0, discriminator: 3840, passcode: 20202021 })
    );
    expect(standard.manualCode).toBe('3497-011-2332');
  });

  it('round-trips every kind of code: what derive makes, parse reads back', () => {
    // A small seeded generator, so a failure is repeatable.
    let seed = 0x2f6e2b1;
    const next = (max: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % max;
    };
    for (let i = 0; i < 1000; i++) {
      const discriminator = next(4096);
      const passcode = 1 + next(99999998);
      if (!isValidPasscode(passcode)) continue;
      const flow = next(3);
      const vendorId = next(65536);
      const productId = next(65536);
      const code = deriveManualCodeFromQr({ discriminator, passcode, commissioningFlow: flow, vendorId, productId });
      const parsed = parseManualCode(code);
      expect(parsed.passcode).toBe(passcode);
      expect(parsed.shortDiscriminator).toBe(discriminator >>> 8);
      expect(parsed.isLong).toBe(flow !== 0);
      if (flow !== 0) expect([parsed.vendorId, parsed.productId]).toEqual([vendorId, productId]);
    }
  });
});
