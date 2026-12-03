import { describe, expect, it, vi } from 'vitest';

// A store whose reads and writes take a moment, as the real one's do.
const saved = new Map<string, string>();
const later = <T>(value: T) => new Promise<T>((done) => setTimeout(() => done(value), 5));
vi.mock('expo-sqlite/kv-store', () => ({
  default: {
    getItem: (key: string) => later(saved.get(key) ?? null),
    setItem: (key: string, value: string) => later(void saved.set(key, value)),
    removeItem: (key: string) => later(void saved.delete(key)),
  },
}));
vi.mock('expo-secure-store', () => ({}));

import { loadPrefs, savePrefs } from '../src/lib/storage';

describe('preferences', () => {
  it('keeps both changes when two are saved at once', async () => {
    // The theme and the lock, changed in two places at the same moment.
    await Promise.all([savePrefs({ theme: 'dark' }), savePrefs({ requireBiometrics: true })]);
    expect(await loadPrefs()).toMatchObject({ theme: 'dark', requireBiometrics: true, lookupMakerModel: true });
  });

  it('carries on after a save fails', async () => {
    const failing = savePrefs({ theme: 'light' });
    saved.set('app.prefs', 'not json'); // the next read falls back to defaults, not a crash
    await failing;
    await expect(savePrefs({ lookupMakerModel: false })).resolves.toMatchObject({ lookupMakerModel: false });
  });
});
