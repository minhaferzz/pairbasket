import { describe, expect, it } from 'vitest';
import { getMissingFields, hasProtocol, isIncomplete, matchesSearch } from '../src/deviceFilters.js';
import type { PairingCode } from '../src/schemas.js';

const base = {
  name: 'Desk Lamp',
  roomId: 'r1',
  categoryId: 'c1',
  status: 'active' as const,
  manufacturer: 'Acme',
  model: 'L-1',
  locationDetail: null,
  codes: [
    {
      id: 'c-matter',
      protocol: 'matter',
      qrPayload: null,
      manualCode: '3497-011-2332',
      decoded: null,
      createdAt: '2026-11-01T00:00:00.000Z',
    },
    {
      id: 'c-homekit',
      protocol: 'homekit',
      qrPayload: null,
      manualCode: '482-91-357',
      decoded: null,
      createdAt: '2026-11-01T00:00:00.000Z',
    },
  ] as PairingCode[],
  serialNumber: null,
  notes: null,
  tags: [{ id: 't1', name: 'Thread' }],
};

describe('device filters (MV-14 / MV-21)', () => {
  it('treats a blank name as missing, and never counts retired devices as incomplete', () => {
    expect(getMissingFields({ ...base, name: '   ', roomId: null })).toEqual(['name', 'room']);
    expect(isIncomplete({ ...base, categoryId: null })).toBe(true);
    expect(isIncomplete({ ...base, categoryId: null, status: 'retired' })).toBe(false);
    expect(isIncomplete({ ...base, categoryId: null, status: 'storage' })).toBe(true);
    expect(isIncomplete(base)).toBe(false);
  });

  it('searches fields, tags, room and category names, case-insensitively and literally', () => {
    expect(matchesSearch(base, 'thread')).toBe(true);
    expect(matchesSearch(base, 'KÜCHE', { roomName: 'Küche' })).toBe(true);
    expect(matchesSearch(base, 'lighting', { categoryName: 'Lighting' })).toBe(true);
    expect(matchesSearch(base, '3497-011')).toBe(true);
    expect(matchesSearch(base, '34970112332')).toBe(true); // bare digits match a formatted code
    expect(matchesSearch(base, '482-91-357')).toBe(true); // any of the device's codes
    expect(matchesSearch(base, 'küche lighting', { roomName: 'Küche', categoryName: 'Lighting' })).toBe(true);
    expect(matchesSearch(base, 'lamp küche', { roomName: 'Küche' })).toBe(false); // a phrase, not keywords
    expect(matchesSearch(base, '%')).toBe(false);
    expect(matchesSearch(base, '_')).toBe(false);
    expect(matchesSearch(base, '   ')).toBe(true);
  });

  it('filters by protocol across all of a device\'s codes', () => {
    expect(hasProtocol(base, 'matter')).toBe(true);
    expect(hasProtocol(base, 'homekit')).toBe(true);
    expect(hasProtocol(base, 'zwave')).toBe(false);
  });
});
