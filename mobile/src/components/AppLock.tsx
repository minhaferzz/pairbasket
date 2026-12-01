import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { loadPrefs, savePrefs, type Prefs } from '@/lib/storage';
import { type Colors, useStyles } from '@/theme';

import { Button } from './ui';

/** How long the app can sit in the background before it asks again. */
const RELOCK_AFTER_MS = 60_000;

interface LockContextValue {
  prefs: Prefs;
  /** Turns the lock on (after a successful check, so nobody locks themselves out) or off. */
  setRequireBiometrics: (on: boolean) => Promise<boolean>;
}

const LockContext = createContext<LockContextValue | null>(null);

export function useLock(): LockContextValue {
  const value = useContext(LockContext);
  if (!value) throw new Error('useLock must be used inside AppLock');
  return value;
}

async function authenticate(prompt: string): Promise<boolean> {
  try {
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: prompt });
    return result.success;
  } catch {
    return false;
  }
}

/**
 * Covers the app with a lock screen when "Require Face ID" (or fingerprint) is on: at launch
 * and after a minute in the background. The codes are the keys to someone's home.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const styles = useStyles(makeStyles);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [locked, setLocked] = useState(false);
  const backgroundedAt = useRef<number | null>(null);

  const unlock = useCallback(async () => {
    if (await authenticate('Unlock MatterVault')) setLocked(false);
  }, []);

  const lock = useCallback(() => {
    setLocked(true);
    void unlock();
  }, [unlock]);

  useEffect(() => {
    void loadPrefs().then((p) => {
      setPrefs(p);
      if (p.requireBiometrics) lock();
    });
  }, [lock]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (!prefs?.requireBiometrics) return;
      if (state === 'background') backgroundedAt.current = Date.now();
      if (state === 'active' && backgroundedAt.current) {
        if (Date.now() - backgroundedAt.current > RELOCK_AFTER_MS) lock();
        backgroundedAt.current = null;
      }
    });
    return () => sub.remove();
  }, [prefs, lock]);

  const setRequireBiometrics = useCallback(async (on: boolean) => {
    if (on) {
      const ready = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      if (!ready || !(await authenticate('Turn on the lock'))) return false;
    }
    setPrefs(await savePrefs({ requireBiometrics: on }));
    return true;
  }, []);

  if (!prefs) return null;

  return (
    <LockContext.Provider value={{ prefs, setRequireBiometrics }}>
      {children}
      {locked ? (
        <View style={styles.cover} accessibilityViewIsModal>
          <Text style={styles.title}>MatterVault is locked</Text>
          <Button title="Unlock" tone="primary" onPress={() => void unlock()} style={{ alignSelf: 'stretch' }} />
        </View>
      ) : null}
    </LockContext.Provider>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.backgroundDeep,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 20,
  },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
});
