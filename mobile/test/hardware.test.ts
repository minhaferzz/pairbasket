import { afterEach, describe, expect, it } from 'vitest';

import { capitalized, hardwareFor, here, setHardware } from '../src/lib/hardware';

describe('hardware', () => {
  afterEach(() => setHardware('phone'));

  it('names Apple hardware as Apple does, and Android by its size', () => {
    expect(hardwareFor('ios', false)).toBe('iPhone');
    expect(hardwareFor('ios', true)).toBe('iPad');
    expect(hardwareFor('android', false)).toBe('phone');
    expect(hardwareFor('android', true)).toBe('tablet');
  });

  it('is "phone" until the app says otherwise, which is what tests see', () => {
    expect(here()).toBe('phone');
    setHardware('iPad');
    expect(here()).toBe('iPad');
  });

  it('capitalizes the start of a name, leaving iPhone and iPad as they are', () => {
    expect(capitalized('phone')).toBe('Phone');
    expect(capitalized('tablet')).toBe('Tablet');
    expect(capitalized('iPhone')).toBe('iPhone');
    expect(capitalized('iPad')).toBe('iPad');
  });
});
