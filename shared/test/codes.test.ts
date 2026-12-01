import { describe, expect, it } from 'vitest';
import {
  ImportBundleSchema,
  PairingCodeError,
  detectProtocol,
  encodeHomeKitQr,
  encodeZWaveQr,
  parseHomeKitQr,
  parseHomeKitSetupCode,
  parsePairingInput,
  parseZWaveDsk,
  parseZWaveQr,
  upgradeExportBundle,
} from '../src/index.js';
import { sha1 } from '../src/zwave/sha1.js';

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

// A published SmartStart example (also used by Z-Wave JS's own tests).
const ZWAVE_QR =
  '900132782003515253545541424344453132333435212223242500100435301537022065520001000000300578';
const DSK = '51525-35455-41424-34445-31323-33435-21222-32425';

describe('sha1', () => {
  it('matches known digests', () => {
    expect(hex(sha1(new TextEncoder().encode('')))).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
    expect(hex(sha1(new TextEncoder().encode('abc')))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    const long = 'a'.repeat(1000);
    expect(hex(sha1(new TextEncoder().encode(long)))).toBe('291e9a6c66994949b57ba5e650361e98fc36b1ba');
  });
});

describe('HomeKit', () => {
  it('parses and formats a typed setup code', () => {
    expect(parseHomeKitSetupCode('48291357').setupCode).toBe('482-91-357');
    expect(parseHomeKitSetupCode('482-91-357').setupCode).toBe('482-91-357');
    expect(parseHomeKitSetupCode(' 482 91 357 ').setupCode).toBe('482-91-357');
  });

  it('rejects codes HomeKit disallows and wrong lengths', () => {
    for (const bad of ['11111111', '12345678', '87654321', '00000000']) {
      expect(() => parseHomeKitSetupCode(bad)).toThrow(/does not allow/);
    }
    expect(() => parseHomeKitSetupCode('4829135')).toThrow(/8 digits/);
    expect(() => parseHomeKitSetupCode('4829135a')).toThrow(/only digits/);
  });

  it('round-trips an X-HM:// payload', () => {
    const qr = encodeHomeKitQr({ setupCode: '482-91-357', setupId: 'AB12', category: 7 });
    expect(qr).toMatch(/^X-HM:\/\/[0-9A-Z]{9}AB12$/);
    const parsed = parseHomeKitQr(qr);
    expect(parsed).toMatchObject({
      setupCode: '482-91-357',
      setupId: 'AB12',
      category: 7,
      categoryName: 'Outlet',
      transports: ['ip'],
    });
  });

  it('decodes a payload in the format HAP-NodeJS produces', () => {
    // HAP-NodeJS: setup code 031-45-154, category 2 (bridge), IP flag, setup ID "TEST".
    const value = 3145154n | (1n << 28n) | (2n << 31n);
    const qr = 'X-HM://' + value.toString(36).toUpperCase().padStart(9, '0') + 'TEST';
    expect(parseHomeKitQr(qr)).toMatchObject({ setupCode: '031-45-154', category: 2, categoryName: 'Bridge' });
  });

  it('accepts lower-case input and rejects damaged payloads', () => {
    const qr = encodeHomeKitQr({ setupCode: '48291357', setupId: 'ZZ99', category: 5 });
    expect(parseHomeKitQr(qr.toLowerCase()).qrPayload).toBe(qr);
    expect(() => parseHomeKitQr('X-HM://123')).toThrow(/incomplete/);
  });
});

describe('Z-Wave', () => {
  it('parses the published SmartStart example', () => {
    const parsed = parseZWaveQr(ZWAVE_QR);
    expect(parsed).toMatchObject({
      version: 'smartstart',
      dsk: DSK,
      pin: '51525',
      securityClasses: ['s2Unauthenticated', 's2Authenticated'],
      genericDeviceClass: 0x11,
      specificDeviceClass: 0x01,
      manufacturerId: 0xfff0,
      productType: 0x0064,
      productId: 0x0003,
      applicationVersion: '2.66',
    });
  });

  it('rejects a QR code with a bad checksum', () => {
    const tampered = ZWAVE_QR.slice(0, 20) + (ZWAVE_QR[20] === '1' ? '2' : '1') + ZWAVE_QR.slice(21);
    expect(() => parseZWaveQr(tampered)).toThrow(/checksum/);
  });

  it('round-trips an encoded QR code', () => {
    const qr = encodeZWaveQr({
      dsk: '18234-50219-33781-04456-29903-61127-08845-52390',
      manufacturerId: 0x0371,
      productType: 0x0002,
      productId: 0x0007,
      securityClasses: ['s2Authenticated', 's2AccessControl'],
    });
    expect(parseZWaveQr(qr)).toMatchObject({
      pin: '18234',
      manufacturerId: 0x0371,
      productType: 0x0002,
      productId: 0x0007,
      securityClasses: ['s2Authenticated', 's2AccessControl'],
    });
  });

  it('parses a typed DSK and explains a bare PIN', () => {
    expect(parseZWaveDsk(DSK.replace(/-/g, ''))).toMatchObject({ dsk: DSK, pin: '51525' });
    expect(parseZWaveDsk(DSK.replace(/-/g, ' ')).dsk).toBe(DSK);
    expect(() => parseZWaveDsk('51525')).toThrow(/5-digit PIN/);
    expect(() => parseZWaveDsk('99999' + '0'.repeat(35))).toThrow(/65535/);
  });
});

describe('detectProtocol and parsePairingInput', () => {
  const homekitQr = encodeHomeKitQr({ setupCode: '48291357', setupId: 'AB12', category: 7 });

  it('detects the protocol from the code', () => {
    expect(detectProtocol('MT:Y.K9042C00KA0648G00')).toBe('matter');
    expect(detectProtocol('34970112332')).toBe('matter');
    expect(detectProtocol('3497-011-2332')).toBe('matter');
    expect(detectProtocol(homekitQr)).toBe('homekit');
    expect(detectProtocol('482-91-357')).toBe('homekit');
    expect(detectProtocol(ZWAVE_QR)).toBe('zwave');
    expect(detectProtocol(DSK)).toBe('zwave');
    expect(detectProtocol('12345')).toBeNull();
    expect(detectProtocol('hello')).toBeNull();
  });

  it('parses each protocol into the stored shape', () => {
    expect(parsePairingInput('MT:Y.K9042C00KA0648G00')).toMatchObject({
      protocol: 'matter',
      inputType: 'qr',
      qrPayload: 'MT:Y.K9042C00KA0648G00',
      manualCode: '3497-011-2332',
    });
    expect(parsePairingInput(homekitQr)).toMatchObject({
      protocol: 'homekit',
      qrPayload: homekitQr,
      manualCode: '482-91-357',
    });
    expect(parsePairingInput(ZWAVE_QR)).toMatchObject({ protocol: 'zwave', manualCode: DSK });
    expect(parsePairingInput(DSK)).toMatchObject({ protocol: 'zwave', qrPayload: null, manualCode: DSK });
  });

  it('lets a hint pick the protocol for typed digits, but not for a QR code', () => {
    // 8 digits read as HomeKit by default; with a Matter hint it fails Matter's checks.
    expect(() => parsePairingInput('48291357', 'matter')).toThrow(PairingCodeError);
    expect(parsePairingInput(homekitQr, 'matter').protocol).toBe('homekit');
  });

  it('gives a readable error for unknown input', () => {
    expect(() => parsePairingInput('1234567')).toThrow(/Matter codes are 11 or 21 digits/);
    // Five digits alone reads as a Z-Wave PIN, and says what to type instead.
    expect(() => parsePairingInput('18234')).toThrow(/looks like the 5-digit PIN/);
    try {
      parsePairingInput('34970112331');
    } catch (err) {
      expect(err).toBeInstanceOf(PairingCodeError);
      expect((err as PairingCodeError).protocol).toBe('matter');
    }
  });
});

describe('export bundles', () => {
  it('upgrades a version 1 export to one Matter code per device', () => {
    const v1 = ImportBundleSchema.parse({
      schemaVersion: 1,
      exportedAt: '2026-11-01T00:00:00.000Z',
      appVersion: '1.0.0',
      rooms: [{ id: 'r1', name: 'Kitchen', sortOrder: 0 }],
      categories: [],
      tags: [],
      devices: [
        {
          id: 'd1',
          name: 'Plug',
          protocol: 'matter',
          qrPayload: 'MT:Y.K9042C00KA0648G00',
          manualCode: '3497-011-2332',
          vendorId: 65521,
          productId: 32768,
          categoryId: null,
          roomId: 'r1',
          locationDetail: null,
          manufacturer: null,
          model: null,
          serialNumber: null,
          status: 'active',
          isFavorite: false,
          notes: null,
          purchaseDate: null,
          tags: [],
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    });
    const upgraded = upgradeExportBundle(v1);
    expect(upgraded.schemaVersion).toBe(2);
    expect(upgraded.devices[0]!.codes).toEqual([
      { protocol: 'matter', qrPayload: 'MT:Y.K9042C00KA0648G00', manualCode: '3497-011-2332' },
    ]);
    expect(upgraded.devices[0]).not.toHaveProperty('qrPayload');
    // Rooms were renamed areas: the old keys map across.
    expect(upgraded.areas).toEqual([{ id: 'r1', name: 'Kitchen', sortOrder: 0 }]);
    expect(upgraded.devices[0]).toMatchObject({ areaId: 'r1' });
    expect(upgraded).not.toHaveProperty('rooms');
    expect(upgraded.devices[0]).not.toHaveProperty('roomId');
  });
});
