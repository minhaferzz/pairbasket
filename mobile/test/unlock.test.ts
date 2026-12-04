import { describe, expect, it } from 'vitest';

import { unlockName } from '../src/lib/unlock';

// expo-local-authentication's AuthenticationType: 1 fingerprint, 2 face, 3 iris.
describe('unlockName', () => {
  it('names the iPhone or iPad lock after what it has', () => {
    expect(unlockName('ios', [2])).toEqual({ label: 'Require Face ID', setUp: 'Face ID or a passcode' });
    expect(unlockName('ios', [1])).toEqual({ label: 'Require Touch ID', setUp: 'Touch ID or a passcode' });
  });

  it('falls back to the passcode on an iPad with neither, or before the types are known', () => {
    expect(unlockName('ios', [])).toEqual({ label: 'Require passcode', setUp: 'a passcode' });
  });

  it('keeps one label on Android, where a screen lock comes first', () => {
    for (const types of [[], [1], [2], [1, 2], [3]]) {
      expect(unlockName('android', types)).toEqual({ label: 'Require unlock', setUp: 'a screen lock' });
    }
  });
});
