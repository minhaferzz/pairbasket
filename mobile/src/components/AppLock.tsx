import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { loadPrefs, savePrefs, type Prefs } from '@/lib/storage';
import { type Colors, useStyles } from '@/theme';

import { BrandMark } from './BrandMark';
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
 *
 * Whether or not the lock is on, the app is also covered while it isn't in front, so the app
 * switcher's snapshot of it shows no codes.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const styles = useStyles(makeStyles);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [locked, setLocked] = useState(false);
  // Not in front: switching apps (iOS snapshots the screen here) or in the background.
  const [away, setAway] = useState(AppState.currentState !== 'active');
  const backgroundedAt = useRef<number | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAway(state !== 'active'));
    return () => sub.remove();
  }, []);

  const unlock = useCallback(async () => {
    if (await authenticate('Unlock PairBasket')) setLocked(false);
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
      {/* While locked, screen readers can't reach what's underneath (TalkBack ignores
          accessibilityViewIsModal, so the content is hidden from both explicitly). */}
      <View
        style={{ flex: 1 }}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={locked}>
        {children}
      </View>
      {locked ? (
        <View style={styles.cover} accessibilityViewIsModal>
          <Text style={styles.title}>PairBasket is locked</Text>
          <Button title="Unlock" tone="primary" onPress={() => void unlock()} style={{ alignSelf: 'stretch' }} />
        </View>
      ) : null}
      {away && !locked ? (
        <View
          style={styles.privacy}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          <BrandMark size={72} color="#ffffff" />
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
    privacy: {
      ...StyleSheet.absoluteFill,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
