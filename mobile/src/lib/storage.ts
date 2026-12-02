import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { parseConnectionQr, type Connection } from './api';

/**
 * The API key lives in the iPhone Keychain or the Android Keystore. The vault itself is the
 * app's SQLite database (localDb.ts); this keeps the connection and the app's preferences.
 */
const CONNECTION_KEY = 'pairbasket.connection';
const PREFS_KEY = 'app.prefs';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface Prefs {
  /** Ask for Face ID / fingerprint when the app opens or returns after a minute away. */
  requireBiometrics: boolean;
  theme: ThemePreference;
  /**
   * Fill in maker and model for new Matter devices from the CSA's public list. The app's own
   * preference: a connected server's setting only covers the server and the web app.
   */
  lookupMakerModel: boolean;
}

const DEFAULT_PREFS: Prefs = { requireBiometrics: false, theme: 'system', lookupMakerModel: true };

export async function loadConnection(): Promise<Connection | null> {
  const raw = await SecureStore.getItemAsync(CONNECTION_KEY);
  return raw ? parseConnectionQr(raw) : null;
}

export async function saveConnection(connection: Connection): Promise<void> {
  await SecureStore.setItemAsync(CONNECTION_KEY, JSON.stringify(connection), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await Storage.getItem(key);
    return raw ? ({ ...fallback, ...JSON.parse(raw) } as T) : fallback;
  } catch {
    return fallback;
  }
}

export const loadPrefs = () => readJson<Prefs>(PREFS_KEY, DEFAULT_PREFS);
/** Saves some preferences, keeping the others as they are. */
// Saves run one after another: each reads the preferences, changes some and writes them all
// back, so two at once (the theme and the lock, say) would otherwise lose one change.
let lastSave: Promise<unknown> = Promise.resolve();

export function savePrefs(change: Partial<Prefs>): Promise<Prefs> {
  const save = lastSave.then(async () => {
    const next = { ...(await loadPrefs()), ...change };
    await Storage.setItem(PREFS_KEY, JSON.stringify(next));
    return next;
  });
  // A failed save doesn't stop the ones after it.
  lastSave = save.catch(() => undefined);
  return save;
}

/** Stop syncing: the key leaves the phone. The vault stays. */
export async function clearConnection(): Promise<void> {
  await SecureStore.deleteItemAsync(CONNECTION_KEY);
}
