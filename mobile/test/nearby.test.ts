import { parseSingleQrPayload, type Device } from '@pairbasket/shared';
import { describe, expect, it } from 'vitest';

import {
  SIGHTING_TTL_MS,
  addSighting,
  advertisementIn,
  nearbyRows,
  nearbyVerdict,
  nearness,
  pruneSightings,
  type Sighting,
} from '../src/lib/nearby';

/** An IKEA GRILLPLATS plug in pairing mode (00 33 0E 7C 11 00 10 00), base64 as ble-plx gives it. */
const PLUG_BASE64 = 'ADMOfBEAEAA=';
const PLUG_QR = 'MT:CUO006F-03SNWG43110';

const plugDevice = (id: string, qr: string): Device => {
  const decoded = parseSingleQrPayload(qr);
  return {
    id,
    name: id,
    codes: [
      {
        id: `${id}-code`,
        createdAt: '',
        protocol: 'matter',
        qrPayload: qr,
        manualCode: decoded.manualCode,
        decoded: { ...decoded, payloadCount: 1 },
      },
    ],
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
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
    external: [],
  };
};

const sighting = (id: string, rssi: number, lastSeen: number, base64 = PLUG_BASE64): Sighting => ({
  id,
  advertisement: advertisementIn({ '0000fff6-0000-1000-8000-00805f9b34fb': base64 })!,
  rssi,
  localName: null,
  lastSeen,
});

describe('advertisementIn', () => {
  it('finds Matter’s service data under its full UUID, in either case, or the short one', () => {
    const expected = { discriminator: 3635, vendorId: 4476, productId: 4096, advertisementVersion: 0 };
    expect(advertisementIn({ '0000fff6-0000-1000-8000-00805f9b34fb': PLUG_BASE64 })).toEqual(expected);
    expect(advertisementIn({ '0000FFF6-0000-1000-8000-00805F9B34FB': PLUG_BASE64 })).toEqual(expected);
    expect(advertisementIn({ fff6: PLUG_BASE64 })).toEqual(expected);
  });

  it('ignores other services and devices with none', () => {
    expect(advertisementIn({ '0000feaa-0000-1000-8000-00805f9b34fb': PLUG_BASE64 })).toBeNull();
    expect(advertisementIn(null)).toBeNull();
    expect(advertisementIn({})).toBeNull();
  });
});

describe('sightings', () => {
  it('keeps one per Bluetooth device, the latest', () => {
    const list = addSighting(addSighting([], sighting('a', -70, 1000)), sighting('a', -50, 2000));
    expect(list).toHaveLength(1);
    expect(list[0]!.rssi).toBe(-50);
  });

  it('drops devices not heard from lately', () => {
    const list = addSighting([], sighting('old', -70, 0));
    expect(addSighting(list, sighting('new', -70, SIGHTING_TTL_MS)).map((s) => s.id)).toEqual(['new']);
    expect(pruneSightings(list, SIGHTING_TTL_MS - 1)).toBe(list);
    expect(pruneSightings(list, SIGHTING_TTL_MS)).toEqual([]);
  });
});

describe('nearbyRows', () => {
  it('puts the device with a saved code first, then nearest', () => {
    const plug = plugDevice('Plug 7', PLUG_QR);
    // Another device in pairing mode, with discriminator 3840 (00 0F) and no saved code.
    const stranger = sighting('b', -40, 0, 'AAAPfBEAEAA=');
    const rows = nearbyRows([stranger, sighting('a', -75, 0)], [plug]);
    expect(rows.map((r) => [r.sighting.id, r.matches[0]?.device.id ?? null])).toEqual([
      ['a', 'Plug 7'],
      ['b', null],
    ]);
  });
});

describe('nearbyVerdict', () => {
  it('says Found only when one saved code fits fully', () => {
    const [one, two] = [plugDevice('Plug 1', PLUG_QR), plugDevice('Plug 2', PLUG_QR)];
    const heard = [sighting('a', -50, 0)];
    expect(nearbyVerdict(nearbyRows(heard, [one])[0]!.matches)).toMatchObject({ kind: 'found' });
    // Two devices that advertise the same discriminator, vendor and product: both are listed.
    const same = nearbyVerdict(nearbyRows(heard, [one, two])[0]!.matches);
    expect(same.kind).toBe('same');
    expect(same.kind === 'same' && same.matches.map((m) => m.device.id)).toEqual(['Plug 1', 'Plug 2']);
    expect(nearbyVerdict([])).toEqual({ kind: 'none' });
  });

  it('drops likely matches when multiple exact matches exist', () => {
    const exact1 = { kind: 'exact' as const, device: plugDevice('Exact 1', PLUG_QR), codeId: 'Exact 1-code' };
    const exact2 = { kind: 'exact' as const, device: plugDevice('Exact 2', PLUG_QR), codeId: 'Exact 2-code' };
    const typed = { kind: 'likely' as const, device: plugDevice('Typed', PLUG_QR), codeId: 'Typed-code' };
    const verdict = nearbyVerdict([exact1, typed, exact2]);
    expect(verdict.kind).toBe('same');
    if (verdict.kind === 'same') expect(verdict.matches.map((m) => m.device.id)).toEqual(['Exact 1', 'Exact 2']);
  });
});

describe('nearness', () => {
  it('reads the signal roughly', () => {
    expect([nearness(-50), nearness(-70), nearness(-90)]).toEqual(['close', 'near', 'far']);
  });
});
