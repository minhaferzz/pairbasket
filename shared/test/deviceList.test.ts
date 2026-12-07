import type { Device } from '../src/schemas.js';
import { describe, expect, it } from 'vitest';

import {
  NO_CRITERIA,
  UNASSIGNED,
  UNLINKED,
  deviceTitle,
  filterDevices,
  filterOptions,
  sortDevices,
} from '../src/deviceList.js';

function device(id: string, extra: Partial<Device> = {}): Device {
  return {
    id,
    name: id,
    codes: [
      { id: `${id}-c`, protocol: 'matter', qrPayload: null, manualCode: '3497-011-2332', decoded: null, createdAt: '' },
    ],
    vendorId: null,
    productId: null,
    categoryId: 'cat',
    areaId: 'office',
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
    external: [],
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    deletedAt: null,
    ...extra,
  } as Device;
}

const names = { areaName: (id: string) => ({ office: 'Office', hall: 'Hallway' })[id], categoryName: () => 'Plugs' };
const devices = [
  device('lamp', { areaId: 'hall', tags: [{ id: 't', name: 'Thread' }] }),
  device('plug'),
  device('old', { status: 'retired' }),
  device('loose', { areaId: null, name: 'Loose' }),
  device('hk', {
    codes: [{ id: 'h', protocol: 'homekit', qrPayload: null, manualCode: '482-91-357', decoded: null, createdAt: '' }],
  }),
];
const ids = (list: Device[]) => list.map((d) => d.id);

describe('filterDevices (same rules as the web app)', () => {
  it('hides retired devices unless asked', () => {
    expect(ids(filterDevices(devices, NO_CRITERIA, names))).not.toContain('old');
    expect(ids(filterDevices(devices, { ...NO_CRITERIA, showRetired: true }, names))).toContain('old');
  });

  it('matches any of the picked areas, including Unassigned', () => {
    const c = { ...NO_CRITERIA, areaIds: ['hall', UNASSIGNED] };
    expect(ids(filterDevices(devices, c, names))).toEqual(['lamp', 'loose']);
  });

  it('narrows across filters: tags and protocols', () => {
    expect(ids(filterDevices(devices, { ...NO_CRITERIA, tagNames: ['Thread'] }, names))).toEqual(['lamp']);
    expect(ids(filterDevices(devices, { ...NO_CRITERIA, protocols: ['homekit'] }, names))).toEqual(['hk']);
    expect(filterDevices(devices, { ...NO_CRITERIA, protocols: ['homekit'], tagNames: ['Thread'] }, names)).toEqual([]);
  });

  it('finds incomplete devices', () => {
    expect(ids(filterDevices(devices, { ...NO_CRITERIA, incompleteOnly: true }, names))).toEqual(['loose']);
  });

  it('filters by linked external source and Unlinked', () => {
    const linkedList = [
      device('ha', { external: [{ source: 'homeassistant', id: 'h1' }] }),
      device('hub', { external: [{ source: 'hubitat', id: '42' }] }),
      device('plain'),
    ];
    expect(ids(filterDevices(linkedList, { ...NO_CRITERIA, sources: ['homeassistant'] }, names))).toEqual(['ha']);
    expect(ids(filterDevices(linkedList, { ...NO_CRITERIA, sources: ['hubitat'] }, names))).toEqual(['hub']);
    expect(ids(filterDevices(linkedList, { ...NO_CRITERIA, sources: [UNLINKED] }, names))).toEqual(['plain']);
    expect(ids(filterDevices(linkedList, { ...NO_CRITERIA, sources: ['homeassistant', UNLINKED] }, names))).toEqual([
      'ha',
      'plain',
    ]);
  });
});

describe('sortDevices', () => {
  it('groups by area name with unassigned last', () => {
    expect(ids(sortDevices(filterDevices(devices, NO_CRITERIA, names), 'area', names))).toEqual([
      'lamp',
      'hk',
      'plug',
      'loose',
    ]);
  });
});

describe('filterOptions', () => {
  it('counts devices per choice and hides empty protocols', () => {
    const o = filterOptions(devices, {
      areas: [{ id: 'office', name: 'Office' }],
      categories: [{ id: 'cat', name: 'Plugs' }],
      tags: [{ name: 'Thread' }],
    });
    expect(o.areas.find((a) => a.value === UNASSIGNED)?.count).toBe(1);
    expect(o.tags[0]?.count).toBe(1);
    expect(o.protocols.map((p) => p.value)).toEqual(['matter', 'homekit']);
    expect(o.sources).toEqual([]);
    expect([o.incomplete, o.retired]).toEqual([1, 1]);

    const withLinks = filterOptions([device('a', { external: [{ source: 'hubitat', id: '42' }] }), device('b')], {
      areas: [],
      categories: [],
      tags: [],
      connectedSources: ['homeassistant'],
    });
    expect(withLinks.sources).toEqual([
      { value: 'homeassistant', label: 'Home Assistant', count: 0 },
      { value: 'hubitat', label: 'hubitat', count: 1 },
      { value: UNLINKED, label: 'Unlinked', count: 1 },
    ]);
  });
});

describe('deviceTitle', () => {
  const codes = [{ manualCode: '3497-011-2332' }] as never;
  it('uses the name, else the model or maker, else the first code', () => {
    expect(deviceTitle({ name: 'Desk lamp', model: 'X', manufacturer: 'Y', codes })).toBe('Desk lamp');
    expect(deviceTitle({ name: null, model: 'BILRESA', manufacturer: 'IKEA', codes })).toBe('BILRESA');
    expect(deviceTitle({ name: null, model: null, manufacturer: 'IKEA', codes })).toBe('IKEA');
    expect(deviceTitle({ name: null, model: null, manufacturer: null, codes })).toBe('3497-011-2332');
    expect(deviceTitle({ name: null, model: null, manufacturer: null, codes: [] })).toBe('Unnamed device');
  });

  it('treats a name of only spaces as no name', () => {
    expect(deviceTitle({ name: '   ', model: 'BILRESA', manufacturer: null, codes })).toBe('BILRESA');
  });
});
