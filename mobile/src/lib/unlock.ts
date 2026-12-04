/**
 * What the lock in Settings is called, from what this phone or tablet can unlock with. Not
 * every iPad has Face ID: some have Touch ID, some only a passcode. Plain TypeScript, so it's
 * tested; `components/AppLock.tsx` reads the device's types with expo-local-authentication.
 */

/** expo-local-authentication's `AuthenticationType` values. */
const FINGERPRINT = 1;
const FACIAL_RECOGNITION = 2;

export interface UnlockName {
  /** The switch: "Require Face ID", "Require Touch ID", "Require passcode" or "Require unlock". */
  label: string;
  /** What to set up when the lock can't turn on: "Set up Face ID or a passcode on this iPad first." */
  setUp: string;
}

/** The names for `os`, given the unlock types the device supports (an empty list before they're known). */
export function unlockName(os: string, types: readonly number[]): UnlockName {
  if (os === 'ios') {
    if (types.includes(FACIAL_RECOGNITION)) return { label: 'Require Face ID', setUp: 'Face ID or a passcode' };
    if (types.includes(FINGERPRINT)) return { label: 'Require Touch ID', setUp: 'Touch ID or a passcode' };
    return { label: 'Require passcode', setUp: 'a passcode' };
  }
  // On Android a fingerprint or face unlock needs a screen lock first, so that's what to set up.
  return { label: 'Require unlock', setUp: 'a screen lock' };
}
