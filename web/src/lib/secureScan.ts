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

/**
 * The HTTPS address of this page, opening straight into the camera scanner. Saved settings
 * are kept per address, so an explicit theme choice travels in the link; otherwise the HTTPS
 * page would open in the default theme and flash.
 */
export function httpsScanUrl(
  httpsPort: number,
  loc: Pick<Location, 'hostname' | 'pathname'> = window.location,
  theme: ThemePreference | null = readStoredTheme()
): string {
  const host = loc.hostname.includes(':') ? `[${loc.hostname}]` : loc.hostname;
  const themePart = theme === 'dark' || theme === 'light' ? `&${THEME_PARAM}=${theme}` : '';
  return `https://${host}:${httpsPort}${loc.pathname}?${SCAN_PARAM}=${SCAN_CAMERA}${themePart}`;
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
  const host = hostname.includes(':') ? `[${hostname}]` : hostname;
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
 * True when the page was opened with `?scan=camera`. The flag is removed from the address
 * bar so a reload or a bookmark doesn't reopen the scanner.
 */
export function consumeScanParam(): boolean {
  const url = new URL(window.location.href);
  if (url.searchParams.get(SCAN_PARAM) !== SCAN_CAMERA) return false;
  url.searchParams.delete(SCAN_PARAM);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return true;
}

/** Leaves for another address. Its own function so tests can intercept it. */
export function navigateTo(url: string): void {
  window.location.assign(url);
}
