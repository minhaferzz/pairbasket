/**
 * Getting a phone from the plain-HTTP address to the built-in HTTPS port, where browsers
 * allow the live camera.
 *
 * The HTTPS port uses a self-signed certificate. A phone that has accepted it once can be
 * sent straight to the HTTPS scanner when Add is tapped. One that hasn't is offered the
 * switch alongside "Take Photo", which works over plain HTTP.
 */

import { readStoredTheme, type ThemePreference } from '../hooks/useTheme.js';

/** The query flag that makes the app open the scanner on its camera tab after the switch. */
export const SCAN_PARAM = 'scan';
export const SCAN_CAMERA = 'camera';

/** Carries an explicit Light or Dark choice across the switch (see index.html). */
export const THEME_PARAM = 'theme';

/** Adding a code to a saved device: which device to reopen in Edit. */
export const DEVICE_PARAM = 'device';
export const FROM_PARAM = 'from';

export interface ScanTarget {
  deviceId: string;
  from: 'edit';
}

/** Where the scanner opens after the switch: a new device, or a code for a saved one. */
export type ScanRequest = { target: ScanTarget | null };

/**
 * The HTTPS address of this page, opening straight into the camera scanner. Saved settings
 * are kept per address, so an explicit theme choice travels in the link; otherwise the HTTPS
 * page would open in the default theme and flash.
 */
/**
 * A hostname as it goes in a URL. `location.hostname` already brackets an IPv6 address
 * (`[::1]`); a bare one gets its brackets here.
 */
export function urlHost(hostname: string): string {
  return hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;
}

export function httpsScanUrl(
  httpsPort: number,
  loc: Pick<Location, 'hostname' | 'pathname'> = window.location,
  theme: ThemePreference | null = readStoredTheme(),
  target: ScanTarget | null = null
): string {
  const host = urlHost(loc.hostname);
  const themePart = theme === 'dark' || theme === 'light' ? `&${THEME_PARAM}=${theme}` : '';
  const targetPart = target
    ? `&${DEVICE_PARAM}=${encodeURIComponent(target.deviceId)}&${FROM_PARAM}=${target.from}`
    : '';
  return `https://${host}:${httpsPort}${loc.pathname}?${SCAN_PARAM}=${SCAN_CAMERA}${targetPart}${themePart}`;
}

/** A phone or tablet, where the live camera is the natural way to scan a sticker. */
export function isTouchDevice(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/** Plain HTTP with an HTTPS port available: the only case where switching is worth offering. */
export function canSwitchToHttps(httpsPort: number | null | undefined): httpsPort is number {
  return Boolean(httpsPort) && !window.isSecureContext;
}

/**
 * Whether this browser already trusts the HTTPS port's certificate. A cross-origin
 * `no-cors` request needs no CORS headers and reveals nothing about the response, but it
 * only resolves if the TLS handshake succeeded, so an untrusted certificate (or a closed
 * port) makes it reject. Some browsers, notably Safari on iOS, may not apply a certificate
 * exception to such background requests; they simply keep getting the manual button.
 */
export async function probeHttpsTrusted(
  httpsPort: number,
  hostname: string = window.location.hostname,
  timeoutMs = 2000
): Promise<boolean> {
  const host = urlHost(hostname);
  try {
    await fetch(`https://${host}:${httpsPort}/api/health`, {
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * The scanner to reopen when the page was opened with `?scan=camera` (and, for a code on a
 * saved device, `&device=…&from=edit`), or null. Only reads the address, so it can run while
 * rendering; clearScanParam removes the flags afterwards.
 */
export function readScanParam(): ScanRequest | null {
  const url = new URL(window.location.href);
  if (url.searchParams.get(SCAN_PARAM) !== SCAN_CAMERA) return null;
  const deviceId = url.searchParams.get(DEVICE_PARAM);
  const from = url.searchParams.get(FROM_PARAM);
  return {
    // `repair` is from links made before adding codes moved to Edit only; it opens Edit too.
    target: deviceId && (from === 'edit' || from === 'repair') ? { deviceId, from: 'edit' } : null,
  };
}

/** Takes the scan request out of the address, so a reload doesn't open the scanner again. */
export function clearScanParam(): void {
  const url = new URL(window.location.href);
  for (const key of [SCAN_PARAM, DEVICE_PARAM, FROM_PARAM]) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

/** Leaves for another address. Its own function so tests can intercept it. */
export function navigateTo(url: string): void {
  window.location.assign(url);
}
