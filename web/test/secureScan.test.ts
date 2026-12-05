import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canSwitchToHttps,
  clearScanParam,
  httpsScanUrl,
  probeHttpsTrusted,
  readScanParam,
  urlHost,
} from '../src/lib/secureScan.js';

/** Reads the request, then tidies the address, as the app does. */
function takeScanParam() {
  const request = readScanParam();
  if (request) clearScanParam();
  return request;
}

function setSecureContext(value: boolean) {
  Object.defineProperty(window, 'isSecureContext', { value, configurable: true });
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('secureScan', () => {
  it('builds the HTTPS scanner address on the same host and path', () => {
    expect(httpsScanUrl(8443, { hostname: '192.168.1.50', pathname: '/' })).toBe(
      'https://192.168.1.50:8443/?scan=camera'
    );
    expect(httpsScanUrl(8443, { hostname: 'tower.local', pathname: '/vault/' })).toBe(
      'https://tower.local:8443/vault/?scan=camera'
    );
    // Browsers give an IPv6 hostname already bracketed; a bare one is bracketed once too.
    expect(httpsScanUrl(8443, { hostname: '[::1]', pathname: '/' })).toBe('https://[::1]:8443/?scan=camera');
    expect(httpsScanUrl(8443, { hostname: '::1', pathname: '/' })).toBe('https://[::1]:8443/?scan=camera');
  });

  it('brackets an IPv6 host exactly once', () => {
    expect(urlHost('[fd00::5]')).toBe('[fd00::5]');
    expect(urlHost('fd00::5')).toBe('[fd00::5]');
    expect(urlHost('tower.local')).toBe('tower.local');
  });

  it('offers the switch only from plain HTTP with an HTTPS port', () => {
    setSecureContext(false);
    expect(canSwitchToHttps(8443)).toBe(true);
    expect(canSwitchToHttps(null)).toBe(false);
    setSecureContext(true);
    expect(canSwitchToHttps(8443)).toBe(false);
  });

  it('reads ?scan=camera, and clearing it removes it from the address, keeping everything else', () => {
    window.history.replaceState(null, '', '/?scan=camera&area=kitchen#top');
    expect(takeScanParam()).toEqual({ target: null });
    expect(window.location.search).toBe('?area=kitchen');
    expect(window.location.hash).toBe('#top');
    expect(takeScanParam()).toBeNull();
  });

  it('carries a device and its dialog across the switch, for adding a code', () => {
    const url = httpsScanUrl(8443, { hostname: 'tower.local', pathname: '/' }, null, {
      deviceId: 'dev 1',
      from: 'edit',
    });
    expect(url).toBe('https://tower.local:8443/?scan=camera&device=dev%201&from=edit');

    window.history.replaceState(null, '', '/?scan=camera&device=dev%201&from=edit&theme=dark');
    expect(takeScanParam()).toEqual({ target: { deviceId: 'dev 1', from: 'edit' } });
    expect(window.location.search).toBe('?theme=dark');

    // An unknown dialog name opens the plain scanner rather than guessing.
    window.history.replaceState(null, '', '/?scan=camera&device=d1&from=settings');
    expect(takeScanParam()).toEqual({ target: null });
  });

  it('ignores other values of the flag', () => {
    window.history.replaceState(null, '', '/?scan=nope');
    expect(takeScanParam()).toBeNull();
    expect(window.location.search).toBe('?scan=nope');
  });

  describe('probeHttpsTrusted', () => {
    const fetchMock = vi.fn<typeof fetch>();
    beforeEach(() => {
      vi.stubGlobal('fetch', fetchMock);
      fetchMock.mockReset();
    });

    it('is true when the HTTPS port answers, and sends no credentials', async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
      await expect(probeHttpsTrusted(8443, 'tower.local')).resolves.toBe(true);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('https://tower.local:8443/api/health');
      expect(init).toMatchObject({ mode: 'no-cors', credentials: 'omit', cache: 'no-store' });
    });

    it('is false when the certificate is not trusted (the request fails)', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
      await expect(probeHttpsTrusted(8443, 'tower.local')).resolves.toBe(false);
    });
  });
});
