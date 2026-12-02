import { describe, expect, it } from 'vitest';
import { connectLink, isPhoneBrowser } from '../src/lib/connectLink.js';

describe('connectLink', () => {
  it('carries the address and code, encoded', () => {
    expect(connectLink('http://192.168.1.20:8484', 'pbp.0190-a.b_c-d')).toBe(
      'pairbasket://connect?server=http%3A%2F%2F192.168.1.20%3A8484&code=pbp.0190-a.b_c-d'
    );
  });
});

describe('isPhoneBrowser', () => {
  const ua = (userAgent: string, maxTouchPoints = 0) => isPhoneBrowser({ userAgent, maxTouchPoints });
  it('knows phones and iPads, including an iPad asking for the desktop site', () => {
    expect(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe(true);
    expect(ua('Mozilla/5.0 (Linux; Android 15; Pixel 9)', 5)).toBe(true);
    expect(ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true);
  });
  it('leaves out desktops', () => {
    expect(ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false);
    expect(ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
  });
});
