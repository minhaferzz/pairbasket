import { describe, expect, it } from 'vitest';
import {
  bytesFromBase64,
  matchMatterAdvertisement,
  parseManualCode,
  parseMatterAdvertisement,
  parseSingleQrPayload,
  type Device,
  type PairingCode,
} from '../src/index.js';

/** An IKEA GRILLPLATS plug in pairing mode, as nRF Connect showed it on an iPad and on Android. */
const PLUG_SERVICE_DATA = Uint8Array.from([0x00, 0x33, 0x0e, 0x7c, 0x11, 0x00, 0x10, 0x00]);
/** The same plug's sticker. */
const PLUG_QR = 'MT:CUO006F-03SNWG43110';

const matterCode = (id: string, raw: string): PairingCode => {
  const decoded = raw.startsWith('MT:') ? parseSingleQrPayload(raw) : parseManualCode(raw);
  return {
    id,
    createdAt: '2026-12-06T00:00:00.000Z',
    protocol: 'matter',
    qrPayload: decoded.kind === 'qr' ? raw : null,
    manualCode: decoded.manualCode,
    decoded: { ...decoded, payloadCount: 1 },
  };
};

const device = (id: string, codes: PairingCode[]): Device => ({
  id,
  name: id,
  codes,
  vendorId: null,
  productId: null,
  categoryId: null,
  areaId: null,
  locationDetail: null,
  manufacturer: null,
  model: null,
  serialNumber: null,
  status: 'active',
  isFavorite: false,
  notes: null,
  stickerImagePath: null,
  deviceImagePath: null,
  purchaseDate: null,
  tags: [],
  createdAt: '2026-12-06T00:00:00.000Z',
  updatedAt: '2026-12-06T00:00:00.000Z',
  deletedAt: null,
  external: [],
});

describe('parseMatterAdvertisement', () => {
  it('reads a real plug’s advertisement', () => {
    expect(parseMatterAdvertisement(PLUG_SERVICE_DATA)).toEqual({
      discriminator: 3635,
      advertisementVersion: 0,
      vendorId: 4476,
      productId: 4096,
    });
  });

  it('agrees with the plug’s QR payload', () => {
    const qr = parseSingleQrPayload(PLUG_QR);
    const ad = parseMatterAdvertisement(PLUG_SERVICE_DATA)!;
    expect([ad.discriminator, ad.vendorId, ad.productId]).toEqual([qr.discriminator, qr.vendorId, qr.productId]);
  });

  it('reads the advertisement version from the top 4 bits', () => {
    expect(parseMatterAdvertisement(Uint8Array.from([0x00, 0x33, 0x1e, 0, 0, 0, 0, 0]))).toMatchObject({
      discriminator: 3635,
      advertisementVersion: 1,
    });
  });

  it('refuses data that isn’t a device ready to pair', () => {
    expect(parseMatterAdvertisement(Uint8Array.from([0x01, 0x33, 0x0e, 0x7c, 0x11, 0x00, 0x10, 0x00]))).toBeNull();
    expect(parseMatterAdvertisement(Uint8Array.from([0x00, 0x33, 0x0e]))).toBeNull();
    expect(parseMatterAdvertisement(new Uint8Array())).toBeNull();
  });
});

describe('bytesFromBase64', () => {
  it('decodes service data as Bluetooth libraries hand it over', () => {
    expect(bytesFromBase64('ADMOfBEAEAA=')).toEqual(PLUG_SERVICE_DATA);
    expect(bytesFromBase64('')).toEqual(new Uint8Array());
  });
});

describe('matchMatterAdvertisement', () => {
  const ad = parseMatterAdvertisement(PLUG_SERVICE_DATA)!;

  it('finds the device whose QR it is, exactly', () => {
    const plug = device('Plug 7', [matterCode('c1', PLUG_QR)]);
    const other = device('Plug 2', [matterCode('c2', 'MT:Y.K9042C00KA0648G00')]);
    expect(matchMatterAdvertisement(ad, [other, plug])).toEqual([{ device: plug, codeId: 'c1', kind: 'exact' }]);
  });

  it('only narrows it down from an 11-digit code, which holds 4 bits of the discriminator', () => {
    const typed = device('Typed plug', [matterCode('c1', '3344-802-9715')]);
    expect(matchMatterAdvertisement(ad, [typed])).toEqual([{ device: typed, codeId: 'c1', kind: 'likely' }]);
    // 3497-011-2332 has short discriminator 15, not 14.
    expect(matchMatterAdvertisement(ad, [device('Other', [matterCode('c2', '3497-011-2332')])])).toEqual([]);
  });

  it('puts exact matches before likely ones', () => {
    const typed = device('Typed', [matterCode('c1', '3344-802-9715')]);
    const scanned = device('Scanned', [matterCode('c2', PLUG_QR)]);
    expect(matchMatterAdvertisement(ad, [typed, scanned]).map((m) => m.kind)).toEqual(['exact', 'likely']);
  });

  it('needs the vendor and product to agree when both are known', () => {
    const elsewhere = { ...ad, vendorId: 0xfff1 };
    expect(matchMatterAdvertisement(elsewhere, [device('Plug', [matterCode('c1', PLUG_QR)])])).toEqual([]);
    // A device that hides its ids still matches on the discriminator.
    const hidden = { ...ad, vendorId: 0, productId: 0 };
    expect(matchMatterAdvertisement(hidden, [device('Plug', [matterCode('c1', PLUG_QR)])])).toHaveLength(1);
  });

  it('skips other protocols and codes without decoded fields', () => {
    const plain = matterCode('c1', PLUG_QR);
    const bare = device('Bare', [{ ...plain, decoded: null }]);
    expect(matchMatterAdvertisement(ad, [bare])).toEqual([]);
  });

  it('prefers a device’s exact code over its likely one, and lists the device once', () => {
    const both = device('Both', [matterCode('typed', '3344-802-9715'), matterCode('qr', PLUG_QR)]);
    expect(matchMatterAdvertisement(ad, [both])).toEqual([{ device: both, codeId: 'qr', kind: 'exact' }]);
  });
});
