import { describe, expect, it } from 'vitest';
import { APP_SCAN_URL, appScanLink, readAppScanRequest } from '../src/index.js';

const HA_ID = '3f2a9c0d8b7e4f6a9c1d2e3f4a5b6c7d';

/** The link's parameters, read the way Expo Router reads them. */
const paramsOf = (link: string) =>
  Object.fromEntries(new URL(link.replace(APP_SCAN_URL, 'https://x/scan')).searchParams);

describe('appScanLink', () => {
  it('carries the id and the details that are set', () => {
    const link = appScanLink({ haDeviceId: HA_ID, name: 'Garage sensor', manufacturer: 'Eve', model: null, area: ' ' });
    expect(link).toBe(`pairbasket://scan?ha=${HA_ID}&name=Garage%20sensor&manufacturer=Eve`);
  });

  it('reads back what it wrote, accents and ampersands included', () => {
    const request = {
      haDeviceId: HA_ID,
      name: 'Café & bar',
      manufacturer: 'Aqara',
      model: 'P2 #1',
      area: 'Kitchen/Dining',
    };
    expect(readAppScanRequest(paramsOf(appScanLink(request)))).toEqual(request);
  });
});

describe('readAppScanRequest', () => {
  it('needs a Home Assistant device id', () => {
    expect(readAppScanRequest({})).toBeNull();
    expect(readAppScanRequest({ ha: 'light.kitchen', name: 'Lamp' })).toBeNull();
  });

  it('takes the first of a repeated parameter, lowercases the id, and drops blanks', () => {
    expect(readAppScanRequest({ ha: HA_ID.toUpperCase(), name: ['Lamp', 'Other'], model: '  ' })).toEqual({
      haDeviceId: HA_ID,
      name: 'Lamp',
      manufacturer: null,
      model: null,
      area: null,
    });
  });

  it('cuts a long detail to a field’s length', () => {
    const read = readAppScanRequest({ ha: HA_ID, name: 'x'.repeat(500), model: 'y'.repeat(500) });
    expect(read?.name).toHaveLength(150);
    expect(read?.model).toHaveLength(120);
  });

  it('refuses an id with more after it, rather than cutting it to one', () => {
    expect(readAppScanRequest({ ha: `${HA_ID}00` })).toBeNull();
  });
});
