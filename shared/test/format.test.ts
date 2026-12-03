import { describe, expect, it } from 'vitest';
import { deviceTitle, plural, sanitizeFilename } from '../src/index.js';

describe('wording both apps share', () => {
  it('plural adds an s, or uses the given form', () => {
    expect(plural(1, 'device')).toBe('1 device');
    expect(plural(0, 'device')).toBe('0 devices');
    expect(plural(2, 'category', 'categories')).toBe('2 categories');
  });

  it('a device is called by its name, else its model, maker or first code', () => {
    const codes = [{ manualCode: '3497-011-2332' }] as Parameters<typeof deviceTitle>[0]['codes'];
    expect(deviceTitle({ name: '  ', model: 'A1', manufacturer: 'Eve', codes })).toBe('A1');
    expect(deviceTitle({ name: null, model: null, manufacturer: null, codes })).toBe('3497-011-2332');
    expect(deviceTitle({ name: null, model: null, manufacturer: null, codes: [] })).toBe('Unnamed device');
  });

  it('file names keep letters, digits, - and _ only', () => {
    expect(sanitizeFilename(' Desk Lamp (Hall) ')).toBe('Desk_Lamp_Hall');
    expect(sanitizeFilename('★')).toBe('device');
  });
});
