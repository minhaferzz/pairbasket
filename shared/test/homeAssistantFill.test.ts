import { describe, expect, it } from 'vitest';
import {
  HOME_ASSISTANT_SOURCE,
  describeHomeAssistantFill,
  homeAssistantFill,
  linkedHomeAssistantId,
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
    const fill = homeAssistantFill(EMPTY, { ...HA, model: 'x'.repeat(200) }, AREAS);
    expect(fill.changes.model).toHaveLength(120);
  });
});

describe('describeHomeAssistantFill', () => {
  it('reads as one line', () => {
    const { items } = homeAssistantFill({ ...EMPTY, serialNumber: 'X' }, HA, AREAS);
    expect(describeHomeAssistantFill(items)).toBe('Manufacturer: Aqara · Model: Presence Sensor FP2 · Area: Kitchen');
  });
});

describe('linkedHomeAssistantId', () => {
  it('is the id only for a Home Assistant link', () => {
    expect(linkedHomeAssistantId({ externalSource: HOME_ASSISTANT_SOURCE, externalId: 'abc' })).toBe('abc');
    expect(linkedHomeAssistantId({ externalSource: 'hubitat', externalId: 'abc' })).toBeNull();
    expect(linkedHomeAssistantId({ externalSource: null, externalId: null })).toBeNull();
  });
});
