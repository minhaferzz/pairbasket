import { describe, expect, it } from 'vitest';
import {
  describeHomeAssistantDiff,
  describeHomeAssistantFill,
  homeAssistantDiff,
  homeAssistantFill,
  type FillableDevice,
} from '../src/index.js';

const EMPTY: FillableDevice = { manufacturer: null, model: null, serialNumber: null, areaId: null };
const HA = { manufacturer: 'Aqara', model: 'Presence Sensor FP2', serialNumber: 'SN-1', area: 'Kitchen' };
const AREAS = [
  { id: 'a1', name: 'Kitchen' },
  { id: 'a2', name: 'Garage' },
];

describe('homeAssistantFill', () => {
  it('fills every empty field Home Assistant has', () => {
    const fill = homeAssistantFill(EMPTY, HA, AREAS);
    expect(fill.changes).toEqual({
      manufacturer: 'Aqara',
      model: 'Presence Sensor FP2',
      serialNumber: 'SN-1',
      areaId: 'a1',
    });
    expect(fill.items.map((i) => i.field)).toEqual(['manufacturer', 'model', 'serialNumber', 'area']);
    expect(fill.newArea).toBeNull();
  });

  it('never fills a field that has a value', () => {
    const device = { manufacturer: 'Mine', model: 'M1', serialNumber: 'X', areaId: 'a2' };
    const fill = homeAssistantFill(device, HA, AREAS);
    expect(fill.items).toEqual([]);
    expect(fill.changes).toEqual({});
    expect(fill.newArea).toBeNull();
  });

  it('counts a field of spaces as empty', () => {
    const fill = homeAssistantFill({ ...EMPTY, manufacturer: '  ', areaId: '' }, HA, AREAS);
    expect(fill.changes.manufacturer).toBe('Aqara');
    expect(fill.changes.areaId).toBe('a1');
  });

  it('skips what Home Assistant leaves empty, and trims what it has', () => {
    const fill = homeAssistantFill(
      EMPTY,
      { manufacturer: ' Aqara ', model: '', serialNumber: null, area: null },
      AREAS
    );
    expect(fill.changes).toEqual({ manufacturer: 'Aqara' });
  });

  it('matches an area by name in any case, and shows the name saved here', () => {
    const fill = homeAssistantFill(EMPTY, { ...HA, area: ' kitchen ' }, AREAS);
    expect(fill.changes.areaId).toBe('a1');
    expect(fill.items.at(-1)).toEqual({ field: 'area', value: 'Kitchen' });
  });

  it('only suggests an area PairBasket doesn’t have', () => {
    const fill = homeAssistantFill(EMPTY, { ...HA, area: 'Attic' }, AREAS);
    expect(fill.newArea).toBe('Attic');
    expect(fill.changes.areaId).toBeUndefined();
    expect(fill.items.some((i) => i.field === 'area')).toBe(false);
  });

  it('suggests no area when the device has one', () => {
    expect(homeAssistantFill({ ...EMPTY, areaId: 'a2' }, { ...HA, area: 'Attic' }, AREAS).newArea).toBeNull();
  });

  it('cuts text to what a device takes', () => {
    const fill = homeAssistantFill(EMPTY, { ...HA, model: 'x'.repeat(200), area: 'a'.repeat(150) }, AREAS);
    expect(fill.changes.model).toHaveLength(120);
    expect(fill.newArea).toHaveLength(100);
  });
});

describe('describeHomeAssistantFill', () => {
  it('reads as one line', () => {
    const { items } = homeAssistantFill({ ...EMPTY, serialNumber: 'X' }, HA, AREAS);
    expect(describeHomeAssistantFill(items)).toBe('Manufacturer: Aqara · Model: Presence Sensor FP2 · Area: Kitchen');
  });
});

describe('homeAssistantDiff', () => {
  it('detects rename and area drift only when both sides are non-empty and disagree', () => {
    const diff = homeAssistantDiff(
      { name: 'Desk Lamp', areaId: 'a2' },
      { name: 'Reading Lamp', area: 'kitchen' },
      AREAS
    );
    expect(diff.changes).toEqual({ name: 'Reading Lamp', areaId: 'a1' });
    expect(diff.items).toEqual([
      { field: 'name', from: 'Desk Lamp', to: 'Reading Lamp' },
      { field: 'area', from: 'Garage', to: 'Kitchen' },
    ]);
    expect(diff.newArea).toBeNull();
    expect(describeHomeAssistantDiff(diff.items)).toBe(
      'Name: Desk Lamp \u2192 Reading Lamp · Area: Garage \u2192 Kitchen'
    );
  });

  it('ignores matching values, case-only area differences, and empty fields', () => {
    expect(homeAssistantDiff({ name: 'Lamp', areaId: 'a1' }, { name: 'Lamp', area: ' kitchen ' }, AREAS)).toEqual({
      items: [],
      changes: {},
      newArea: null,
      fromArea: null,
    });
    expect(homeAssistantDiff({ name: null, areaId: null }, { name: 'Reading Lamp', area: 'Kitchen' }, AREAS)).toEqual({
      items: [],
      changes: {},
      newArea: null,
      fromArea: null,
    });
  });

  it('reports a moved-to area PairBasket lacks as newArea + fromArea', () => {
    const diff = homeAssistantDiff({ name: 'Lamp', areaId: 'a1' }, { name: 'Lamp', area: 'Attic' }, AREAS);
    expect(diff.items).toEqual([]);
    expect(diff.changes).toEqual({});
    expect(diff.newArea).toBe('Attic');
    expect(diff.fromArea).toBe('Kitchen');
  });

  it('allows device names up to 150 chars without false drift', () => {
    const longName = 'n'.repeat(140);
    expect(homeAssistantDiff({ name: longName, areaId: null }, { name: longName, area: null }, AREAS).items).toEqual(
      []
    );
    const overMax = 'n'.repeat(180);
    expect(homeAssistantDiff({ name: 'Short', areaId: null }, { name: overMax, area: null }, AREAS).changes.name).toBe(
      'n'.repeat(150)
    );
  });
});
