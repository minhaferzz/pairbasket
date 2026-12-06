import { describe, expect, it } from 'vitest';
import { deviceHash, parseDeviceHash } from '../src/lib/deviceRoute.js';

describe('Device link address', () => {
  it('reads a device by PairBasket’s id, or by its id in another system', () => {
    expect(parseDeviceHash('#device/0193c2a4')).toEqual({ id: '0193c2a4' });
    expect(parseDeviceHash('#device/HomeAssistant/3f2a')).toEqual({ source: 'homeassistant', externalId: '3f2a' });
    expect(parseDeviceHash('#device/my-sheet/light.pantry%2F2')).toEqual({
      source: 'my-sheet',
      externalId: 'light.pantry/2',
    });
  });

  it('ignores anything else', () => {
    for (const hash of ['', '#settings', '#device/', '#device/a/', '#device/a/b/c', '#device/%zz']) {
      expect(parseDeviceHash(hash)).toBeNull();
    }
  });

  it('writes the address back', () => {
    expect(deviceHash({ id: 'abc' })).toBe('#device/abc');
    expect(deviceHash({ source: 'my-sheet', externalId: 'light.pantry/2' })).toBe('#device/my-sheet/light.pantry%2F2');
    expect(parseDeviceHash(deviceHash({ source: 'homeassistant', externalId: 'x y' }))).toEqual({
      source: 'homeassistant',
      externalId: 'x y',
    });
  });
});
