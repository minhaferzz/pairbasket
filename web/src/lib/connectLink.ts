/**
 * The link that opens the PairBasket app's Connect screen with this server and a pairing
 * code filled in. The app asks before connecting, and takes only a pairing code from a link.
 */
export function connectLink(serverUrl: string, code: string): string {
  return `pairbasket://connect?server=${encodeURIComponent(serverUrl)}&code=${encodeURIComponent(code)}`;
}

/** Whether this browser is on a phone or tablet, where the app may be installed. */
export function isPhoneBrowser(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): boolean {
  if (/Android|iPhone|iPad|iPod/i.test(nav.userAgent)) return true;
  // iPadOS asks for desktop sites, so it says Macintosh; a Mac has no touch screen.
  return /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1;
}
