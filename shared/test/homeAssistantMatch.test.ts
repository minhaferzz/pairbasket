import { describe, expect, it } from 'vitest';
import {
  hasDsk,
  homeAssistantProtocol,
  matchesWords,
  namesClose,
  rankHomeAssistantDevices,
  suggestHomeAssistantLinks,
  type HomeAssistantDevice,
  type MatchableDevice,
} from '../src/index.js';

const hex = (n: number) => n.toString(16).padStart(32, '0');

function ha(n: number, fields: Partial<HomeAssistantDevice> = {}): HomeAssistantDevice {
  return {
    id: hex(n),
    name: `Device ${n}`,
    manufacturer: null,
    model: null,
    serialNumber: null,
    area: null,
    integration: 'matter',
    ...fields,
  };
}

function pb(id: string, fields: Partial<MatchableDevice> = {}): MatchableDevice {
  return {
    id,
    name: null,
    manufacturer: null,
    model: null,
    serialNumber: null,
    areaId: null,
    external: [],
    ...fields,
  };
}

const areas = new Map([
  ['kitchen', 'Kitchen'],
  ['hall', 'Hall'],
]);

describe('namesClose', () => {
  it('ignores case, spacing and punctuation, and an added word such as the area', () => {
    expect(namesClose('Pantry light', 'pantry-LIGHT')).toBe(true);
    expect(namesClose('Pantry light', 'Kitchen Pantry Light')).toBe(true);
    expect(namesClose('Café lamp', 'Cafe lamp')).toBe(true);
    expect(namesClose('Pantry light', 'Porch light')).toBe(false);
    expect(namesClose(null, 'Porch light')).toBe(false);
  });

  it('takes initials for the words they stand for', () => {
    expect(namesClose('Office Air Quality Sensor', 'Office AQS')).toBe(true);
    expect(namesClose('Living Air Quality Sensor', 'Living Room AQS')).toBe(true);
    expect(namesClose('Play Air Quality Sensor', 'Play Room AQS')).toBe(true);
    expect(namesClose('Office Air Quality Sensor', 'Office AQX')).toBe(false);
    expect(namesClose('Living Air Quality Sensor', 'Living Room AQX')).toBe(false);
    expect(namesClose('Olivia Air Quality Sensor', 'Tyler AQS')).toBe(false);
    expect(namesClose('Olivia Air Quality Sensor', 'Tyler Room AQS')).toBe(false);
  });

  it('finds a name that is only its area close to nothing but itself', () => {
    expect(namesClose('Olivia Air Quality Sensor', 'Olivia', ['Olivia'])).toBe(false);
    expect(namesClose('Living Air Quality Sensor', 'Living', ['Living', 'Living Room'])).toBe(false);
    expect(namesClose('Olivia Lamp', 'Olivia Light', ['Olivia'])).toBe(false);
    expect(namesClose('Olivia', 'Olivia', ['Olivia'])).toBe(true);
  });
});

describe('suggestHomeAssistantLinks', () => {
  it('matches by serial number, then maker, model and name, then name and area', () => {
    const devices = [
      pb('lock', { name: 'Front door', serialNumber: 'SN-12345' }),
      pb('plug', { name: 'Desk plug', manufacturer: 'Eve', model: 'Energy' }),
      pb('light', { name: 'Pantry light', areaId: 'kitchen' }),
      pb('none', { name: 'Garage opener' }),
    ];
    const haDevices = [
      ha(1, { name: 'Lock', serialNumber: 'sn 12345' }),
      ha(2, { name: 'Office desk plug', manufacturer: 'EVE', model: 'energy' }),
      ha(3, { name: 'Kitchen pantry light', area: 'Kitchen' }),
      ha(4, { name: 'Pantry light', area: 'Hall' }),
    ];
    const suggestions = suggestHomeAssistantLinks(devices, haDevices, areas);
    expect(Object.fromEntries(suggestions)).toEqual({
      lock: { haDeviceId: hex(1), reason: 'serial' },
      plug: { haDeviceId: hex(2), reason: 'model' },
      light: { haDeviceId: hex(3), reason: 'area' },
    });
  });

  it('prefers the same maker and model in the same area to a name that is only the area', () => {
    const rooms = new Map([['olivia', 'Olivia']]);
    const kind = { manufacturer: 'IKEA of Sweden', model: 'ALPSTUGA air quality monitor' };
    const suggestions = suggestHomeAssistantLinks(
      [pb('aqs', { name: 'Olivia Air Quality Sensor', areaId: 'olivia', ...kind })],
      [
        ha(1, { name: 'Olivia', area: 'Olivia', manufacturer: 'VeSync', model: 'LUH-A602S-WUSC' }),
        ha(2, { name: 'Olivia AQS', area: 'Olivia', ...kind }),
        ha(3, { name: 'Tyler AQS', area: 'Tyler', ...kind }),
      ],
      rooms
    );
    expect(suggestions.get('aqs')).toEqual({ haDeviceId: hex(2), reason: 'model' });

    // Without a close name, the same maker and model in the same area still wins.
    const unnamed = suggestHomeAssistantLinks(
      [pb('aqs', { name: 'Sensor', areaId: 'olivia', manufacturer: 'IKEA of Sweden', model: 'ALPSTUGA' })],
      [ha(1, { name: 'Olivia', area: 'Olivia' }), ha(2, { name: 'Olivia AQS', area: 'Olivia', ...kind })],
      rooms
    );
    expect(unnamed.get('aqs')).toEqual({ haDeviceId: hex(2), reason: 'modelArea' });
  });

  it('ignores a serial number too short to mean anything', () => {
    const suggestions = suggestHomeAssistantLinks(
      [pb('a', { serialNumber: '0' })],
      [ha(1, { serialNumber: '0' })],
      areas
    );
    expect(suggestions.size).toBe(0);
  });

  it('suggests nothing when a device fits two equally', () => {
    const suggestions = suggestHomeAssistantLinks(
      [pb('a', { name: 'Light', areaId: 'kitchen' })],
      [ha(1, { name: 'Kitchen light', area: 'Kitchen' }), ha(2, { name: 'Ceiling light', area: 'Kitchen' })],
      areas
    );
    expect(suggestions.size).toBe(0);
  });

  it('breaks same-tier model ties by area agreement and exact name', () => {
    const rooms = new Map([
      ['bathroom', 'Bathroom'],
      ['office', 'Office'],
    ]);
    const sensor = { manufacturer: 'IKEA of Sweden', model: 'TIMMERFLOTTE temp/hmd sensor' };
    const button = { manufacturer: 'IKEA of Sweden', model: 'BILRESA dual button' };
    const suggestions = suggestHomeAssistantLinks(
      [
        pb('bath', { name: 'Bathroom Sensor', areaId: 'bathroom', ...sensor }),
        pb('bench', { name: 'Office Workbench Button', areaId: 'office', ...button }),
      ],
      [
        ha(1, { name: 'Bathroom Sensor', area: 'Bathroom', ...sensor }),
        ha(2, { name: 'Master Bathroom Sensor', area: 'Master Bathroom', ...sensor }),
        ha(3, { name: 'Workbench Button', area: 'Office', ...button }),
        ha(4, { name: 'Office Button', area: 'Office', ...button }),
      ],
      rooms
    );
    expect(Object.fromEntries(suggestions)).toEqual({
      bath: { haDeviceId: hex(1), reason: 'model' },
      bench: { haDeviceId: hex(3), reason: 'model' },
    });
  });

  it('suggests shortened room-named models when initials make the long form shorter', () => {
    const rooms = new Map([
      ['living', 'Living'],
      ['play', 'Play'],
    ]);
    const aqs = { manufacturer: 'IKEA of Sweden', model: 'ALPSTUGA air quality monitor' };
    const suggestions = suggestHomeAssistantLinks(
      [
        pb('living', { name: 'Living Air Quality Sensor', areaId: 'living', ...aqs }),
        pb('play', { name: 'Play Air Quality Sensor', areaId: 'play', ...aqs }),
      ],
      [
        ha(1, { name: 'Living Room AQS', area: 'Living Room', ...aqs }),
        ha(2, { name: 'Play Room AQS', area: 'Family room', ...aqs }),
        ha(3, { name: 'Master AQS', area: 'Master', ...aqs }),
      ],
      rooms
    );
    expect(Object.fromEntries(suggestions)).toEqual({
      living: { haDeviceId: hex(1), reason: 'model' },
      play: { haDeviceId: hex(2), reason: 'model' },
    });
  });

  it('prefers a close area match over an unrelated or missing area, but still below an exact area match', () => {
    const rooms = new Map([
      ['living', 'Living'],
      ['bathroom', 'Bathroom'],
    ]);
    const kind = { manufacturer: 'IKEA of Sweden', model: 'ALPSTUGA air quality monitor' };
    const closeAreaWin = suggestHomeAssistantLinks(
      [pb('living', { name: 'Living Air Quality Sensor', areaId: 'living', ...kind })],
      [
        ha(1, { name: 'Living Room AQS', area: 'Living Room', ...kind }),
        ha(2, { name: 'Living Room AQS', area: 'Hall', ...kind }),
        ha(3, { name: 'Living Room AQS', area: null, ...kind }),
      ],
      rooms
    );
    expect(closeAreaWin.get('living')).toEqual({ haDeviceId: hex(1), reason: 'model' });

    const exactAreaWin = suggestHomeAssistantLinks(
      [pb('bath', { name: 'Bath Sensor', areaId: 'bathroom', ...kind })],
      [
        ha(1, { name: 'Bath Sensor', area: 'Bathroom', ...kind }),
        ha(2, { name: 'Bath Sensor', area: 'Master Bathroom', ...kind }),
      ],
      rooms
    );
    expect(exactAreaWin.get('bath')).toEqual({ haDeviceId: hex(1), reason: 'model' });
  });

  it('gives a wanted device to the one that fits it best, or to neither', () => {
    const target = ha(1, { name: 'Lamp', area: 'Kitchen', serialNumber: 'ABCD-1' });
    const bySerial = suggestHomeAssistantLinks(
      [pb('serial', { serialNumber: 'abcd1' }), pb('name', { name: 'Lamp', areaId: 'kitchen' })],
      [target],
      areas
    );
    expect(Object.fromEntries(bySerial)).toEqual({ serial: { haDeviceId: hex(1), reason: 'serial' } });

    const tie = suggestHomeAssistantLinks(
      [pb('a', { name: 'Lamp', areaId: 'kitchen' }), pb('b', { name: 'lamp', areaId: 'kitchen' })],
      [target],
      areas
    );
    expect(tie.size).toBe(0);
  });

  it('skips devices already linked and Home Assistant devices taken, but not ids from another source', () => {
    const devices = [
      pb('linked', { name: 'Lamp', areaId: 'kitchen', external: [{ source: 'homeassistant', id: hex(1) }] }),
      pb('wants-taken', { name: 'Lamp', areaId: 'kitchen' }),
      pb('scripted', { name: 'Fan', areaId: 'hall', external: [{ source: 'my-script', id: 'fan-1' }] }),
    ];
    const suggestions = suggestHomeAssistantLinks(
      devices,
      [ha(1, { name: 'Lamp', area: 'Kitchen' }), ha(2, { name: 'Fan', area: 'Hall' })],
      areas
    );
    expect([...suggestions.keys()]).toEqual(['scripted']);
  });
});

describe('rankHomeAssistantDevices', () => {
  it('puts the likeliest first, then sorts by name', () => {
    const device = pb('a', { name: 'Pantry light', manufacturer: 'Eve', model: 'Light', areaId: 'kitchen' });
    const ranked = rankHomeAssistantDevices(
      device,
      [
        ha(1, { name: 'Zigbee hub' }),
        ha(2, { name: 'Another hub' }),
        ha(3, { name: 'Pantry light', area: 'Kitchen' }),
        ha(4, { name: 'Strip', manufacturer: 'Eve', model: 'Light' }),
      ],
      'Kitchen'
    );
    expect(ranked.map((d) => d.name)).toEqual(['Pantry light', 'Strip', 'Another hub', 'Zigbee hub']);
  });
});

describe('homeAssistantProtocol and matchesWords', () => {
  it('knows the integrations whose devices have pairing codes', () => {
    expect(homeAssistantProtocol('matter')).toBe('matter');
    expect(homeAssistantProtocol('zwave_js')).toBe('zwave');
    expect(homeAssistantProtocol('homekit_controller')).toBe('homekit');
    expect(homeAssistantProtocol('cast')).toBeNull();
    expect(homeAssistantProtocol(null)).toBeNull();
    expect(homeAssistantProtocol('toString')).toBeNull();
    expect(homeAssistantProtocol('constructor')).toBeNull();
  });

  it('finds every word typed, in any of the fields', () => {
    expect(matchesWords('aqs master', 'Master AQS', 'Master', 'IKEA of Sweden')).toBe(true);
    expect(matchesWords('ikea leak', 'Laundry Leak Sensor', 'Laundry', 'IKEA of Sweden')).toBe(true);
    expect(matchesWords('ikea lamp', 'Laundry Leak Sensor', 'IKEA of Sweden')).toBe(false);
    expect(matchesWords('  ', 'Anything')).toBe(true);
  });

  it('lifts a device whose kind of code fits the integration', () => {
    const device = pb('a', { name: 'Sensor', codes: [{ protocol: 'zwave' } as never] });
    const ranked = rankHomeAssistantDevices(
      device,
      [ha(1, { name: 'Sensor', integration: 'matter' }), ha(2, { name: 'Sensor', integration: 'zwave_js' })],
      null
    );
    expect(ranked.map((d) => d.integration)).toEqual(['zwave_js', 'matter']);
  });
});

describe('matching by Z-Wave code', () => {
  const DSK = '58159-12345-23456-34567-45678-56789-01234-12345';
  const zwaveCode = (manualCode: string) => ({ protocol: 'zwave', manualCode }) as never;

  it('compares a saved Z-Wave code’s digits with the DSK Home Assistant has', () => {
    expect(hasDsk({ codes: [zwaveCode(DSK)] }, DSK)).toBe(true);
    expect(hasDsk({ codes: [zwaveCode(DSK.replace(/-/g, ' '))] }, DSK)).toBe(true);
    expect(hasDsk({ codes: [zwaveCode(DSK)] }, DSK.replace(/^58159/, '58158'))).toBe(false);
    expect(hasDsk({ codes: [{ protocol: 'matter', manualCode: DSK } as never] }, DSK)).toBe(false);
    expect(hasDsk({ codes: [zwaveCode(DSK)] }, undefined)).toBe(false);
    expect(hasDsk({}, DSK)).toBe(false);
  });

  it('suggests the device with the same code first, over a serial number or a name', () => {
    const device = pb('a', { name: 'Hall switch', serialNumber: 'SN-12345', codes: [zwaveCode(DSK)] });
    const suggestions = suggestHomeAssistantLinks(
      [device],
      [
        ha(1, { name: 'Hall switch', serialNumber: 'SN-12345', integration: 'zwave_js' }),
        ha(2, { name: 'Something else', integration: 'zwave_js', zwaveDsk: DSK }),
      ],
      areas
    );
    expect(suggestions.get('a')).toEqual({ haDeviceId: hex(2), reason: 'code' });
  });
});
