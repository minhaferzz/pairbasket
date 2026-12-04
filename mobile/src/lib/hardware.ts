/**
 * What the app runs on, in the words people use for it: "iPhone" or "iPad" (as Apple's own
 * apps say), "phone" or "tablet" on Android. Messages say "on this iPad" rather than "on this
 * phone", and never "on this device": in PairBasket, a device is a smart-home device.
 *
 * Plain TypeScript, so the modules that build messages work in tests too. The app sets the
 * real answer once at startup (`src/app/_layout.tsx`); until then, and in tests, it's "phone".
 */
export type Hardware = 'iPhone' | 'iPad' | 'phone' | 'tablet';

/** The word for a device running `os`, a tablet or not. */
export function hardwareFor(os: string, tablet: boolean): Hardware {
  if (os === 'ios') return tablet ? 'iPad' : 'iPhone';
  return tablet ? 'tablet' : 'phone';
}

let current: Hardware = 'phone';

/** Called once at startup, with what the app is running on. */
export function setHardware(hardware: Hardware): void {
  current = hardware;
}

/** "iPhone", "iPad", "phone" or "tablet": for "on this …", "the …'s Settings" and so on. */
export function here(): Hardware {
  return current;
}

/** For the start of a name or sentence: "Phone", "Tablet"; "iPhone" and "iPad" stay as they are. */
export function capitalized(hardware: Hardware): string {
  return hardware.startsWith('i') ? hardware : hardware[0].toUpperCase() + hardware.slice(1);
}
