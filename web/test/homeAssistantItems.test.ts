import { describe, expect, it } from 'vitest';
import { haPage } from '../src/lib/homeAssistantItems.js';

describe('A device’s page in Home Assistant', () => {
  it('is under the address, by its id', () => {
    expect(haPage('http://ha.local:8123', 'a'.repeat(32))).toBe(
      `http://ha.local:8123/config/devices/device/${'a'.repeat(32)}`
    );
  });

  it('keeps an id from an import to one path segment, so it can’t lead to another page', () => {
    const url = new URL(haPage('http://ha.local:8123', '../../../developer-tools/service?x#y'));
    expect(url.origin).toBe('http://ha.local:8123');
    expect(url.pathname.startsWith('/config/devices/device/')).toBe(true);
    expect(url.search).toBe('');
    expect(url.hash).toBe('');
  });
});
