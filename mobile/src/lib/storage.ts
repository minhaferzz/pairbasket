import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { parseConnectionQr, type Connection, type CreateDeviceInput } from './api';

/**
 * The API key lives in the iPhone Keychain or the Android Keystore. The vault itself is the
 * app's SQLite database (localDb.ts); this keeps the connection and the app's preferences.
 */
const CONNECTION_KEY = 'pairbasket.connection';
/** Before the vault moved to the phone: a copy of the server's vault, and devices queued offline. */
const OLD_SNAPSHOT_KEY = 'vault.snapshot';
const OLD_QUEUE_KEY = 'vault.queue';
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

/** Devices saved offline by an older version of the app, still waiting to be sent. */
export async function loadQueue(): Promise<{ input: CreateDeviceInput }[]> {
  try {
    const raw = await Storage.getItem(OLD_QUEUE_KEY);
    return raw
      ? (JSON.parse(raw) as { input: CreateDeviceInput; state?: string }[]).filter((q) => q.state !== 'invalid')
      : [];
  } catch {
    return [];
  }
}

/** Removes the older version's copy and queue, once their devices are in the vault. */
export async function clearOldCopy(): Promise<void> {
  await Storage.removeItem(OLD_SNAPSHOT_KEY);
  await Storage.removeItem(OLD_QUEUE_KEY);
}

export const loadPrefs = () => readJson<Prefs>(PREFS_KEY, DEFAULT_PREFS);
/** Saves some preferences, keeping the others as they are. */
export async function savePrefs(change: Partial<Prefs>): Promise<Prefs> {
  const next = { ...(await loadPrefs()), ...change };
  await Storage.setItem(PREFS_KEY, JSON.stringify(next));
  return next;
}

/** Stop syncing: the key leaves the phone. The vault stays. */
export async function clearConnection(): Promise<void> {
  await SecureStore.deleteItemAsync(CONNECTION_KEY);
}
