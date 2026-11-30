import { describe, expect, it } from 'vitest';
import { getMissingFields, isIncomplete, matchesSearch } from '../src/deviceFilters.js';

const base = {
  name: 'Desk Lamp',
  roomId: 'r1',
  categoryId: 'c1',
  status: 'active' as const,
  manufacturer: 'Acme',
  model: 'L-1',
  locationDetail: null,
  manualCode: '3497-011-2332',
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
    expect(matchesSearch(base, 'küche lighting', { roomName: 'Küche', categoryName: 'Lighting' })).toBe(true);
    expect(matchesSearch(base, 'lamp küche', { roomName: 'Küche' })).toBe(false); // a phrase, not keywords
    expect(matchesSearch(base, '%')).toBe(false);
    expect(matchesSearch(base, '_')).toBe(false);
    expect(matchesSearch(base, '   ')).toBe(true);
  });
});
