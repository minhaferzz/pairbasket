import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { parseConnectionQr, type Connection } from './api';
import { EMPTY_SNAPSHOT, type PendingDevice, type VaultSnapshot } from './sync';

/**
 * The API key lives in the iPhone Keychain or the Android Keystore. The vault copy and the
 * offline queue live in the app's own SQLite store, which only this app can read.
 */
const CONNECTION_KEY = 'pairbasket.connection';
const SNAPSHOT_KEY = 'vault.snapshot';
const QUEUE_KEY = 'vault.queue';
const PREFS_KEY = 'app.prefs';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface Prefs {
  /** Ask for Face ID / fingerprint when the app opens or returns after a minute away. */
  requireBiometrics: boolean;
  theme: ThemePreference;
  /**
   * With the vault on the phone: fill in maker and model for new Matter devices from the CSA's
   * public list. (With a server connected, the server's own setting decides.)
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

export const loadSnapshot = () => readJson<VaultSnapshot>(SNAPSHOT_KEY, EMPTY_SNAPSHOT);
export const saveSnapshot = (s: VaultSnapshot) => Storage.setItem(SNAPSHOT_KEY, JSON.stringify(s));

export async function loadQueue(): Promise<PendingDevice[]> {
  try {
    const raw = await Storage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as PendingDevice[]) : [];
  } catch {
    return [];
  }
}
export const saveQueue = (q: PendingDevice[]) => Storage.setItem(QUEUE_KEY, JSON.stringify(q));

export const loadPrefs = () => readJson<Prefs>(PREFS_KEY, DEFAULT_PREFS);
/** Saves some preferences, keeping the others as they are. */
export async function savePrefs(change: Partial<Prefs>): Promise<Prefs> {
  const next = { ...(await loadPrefs()), ...change };
  await Storage.setItem(PREFS_KEY, JSON.stringify(next));
  return next;
}

/** Disconnect: the key, the copy and the queue all leave the phone. */
export async function clearAll(): Promise<void> {
  await SecureStore.deleteItemAsync(CONNECTION_KEY);
  await Storage.removeItem(SNAPSHOT_KEY);
  await Storage.removeItem(QUEUE_KEY);
}
