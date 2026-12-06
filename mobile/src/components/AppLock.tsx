import * as LocalAuthentication from 'expo-local-authentication';
import * as SplashScreen from 'expo-splash-screen';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Modal, Platform, StyleSheet, Text, View } from 'react-native';

import { loadPrefs, savePrefs, type Prefs } from '@/lib/storage';
import { unlockName, type UnlockName } from '@/lib/unlock';
import { type Colors, useStyles } from '@/theme';

import { BrandMark } from './BrandMark';
import { Button } from './ui';

/** How long the app can sit in the background before it asks again. */
const RELOCK_AFTER_MS = 60_000;

interface LockContextValue {
  prefs: Prefs;
  /**
   * Turns the lock on (after a successful check, so nobody locks themselves out) or off.
   * `'no-lock'`: this phone or tablet has no lock to use; `'cancelled'`: the check didn't pass.
   */
  setRequireBiometrics: (on: boolean) => Promise<'done' | 'no-lock' | 'cancelled'>;
  /** What the lock is called on this phone or tablet ("Require Face ID", "Require Touch ID"…). */
  unlockNames: UnlockName;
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
 * Covers the app with a lock screen when "Require Face ID" (Touch ID, passcode, unlock) is on: at launch
 * and after a minute in the background. The codes are the keys to someone's home.
 *
 * Whether or not the lock is on, the app is also covered while it isn't in front, so the app
 * switcher's snapshot of it shows no codes.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const styles = useStyles(makeStyles);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [unlockNames, setUnlockNames] = useState(() => unlockName(Platform.OS, []));
  const [locked, setLocked] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  // Not in front: switching apps (iOS snapshots the screen here) or in the background.
  const [away, setAway] = useState(AppState.currentState !== 'active');
  const backgroundedAt = useRef<number | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAway(state !== 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (locked) void SplashScreen.hideAsync();
  }, [locked]);

  useEffect(() => {
    if (!locked) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [locked]);

  const unlock = useCallback(async () => {
    if (await authenticate('Unlock PairBasket')) setLocked(false);
  }, []);

  const lock = useCallback(() => {
    setLocked(true);
    void unlock();
  }, [unlock]);

  useEffect(() => {
    // What this device unlocks with is read with the prefs, so Settings never shows a
    // placeholder name first.
    void Promise.all([loadPrefs(), LocalAuthentication.supportedAuthenticationTypesAsync().catch(() => [])]).then(
      ([p, types]) => {
        setUnlockNames(unlockName(Platform.OS, types));
        setPrefs(p);
        if (p.requireBiometrics) lock();
      }
    );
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
      // Any lock will do: Face ID, Touch ID, a fingerprint, or just a passcode (an iPad without
      // either, or a phone with only a PIN). Unlocking falls back to the passcode anyway.
      const ready =
        (await LocalAuthentication.getEnrolledLevelAsync().catch(() => LocalAuthentication.SecurityLevel.NONE)) !==
        LocalAuthentication.SecurityLevel.NONE;
      if (!ready) return 'no-lock' as const;
      setAuthenticating(true);
      let ok = false;
      try {
        ok = await authenticate('Turn on the lock');
      } finally {
        setAuthenticating(false);
      }
      if (!ok) return 'cancelled' as const;
    }
    setPrefs(await savePrefs({ requireBiometrics: on }));
    return 'done' as const;
  }, []);

  if (!prefs) return null;

  const showPrivacy = away && !locked && !authenticating;

  return (
    <LockContext.Provider value={{ prefs, setRequireBiometrics, unlockNames }}>
      {locked ? (
        <View style={styles.cover} accessibilityViewIsModal>
          <Text style={styles.title}>PairBasket is locked</Text>
          <Button title="Unlock" tone="primary" onPress={() => void unlock()} style={{ alignSelf: 'stretch' }} />
        </View>
      ) : (
        children
      )}
      <Modal
        visible={showPrivacy}
        transparent
        animationType="none"
        presentationStyle="overFullScreen"
        statusBarTranslucent
        onRequestClose={() => undefined}>
        <View
          style={styles.privacy}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          <BrandMark size={72} color="#ffffff" />
        </View>
      </Modal>
    </LockContext.Provider>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    cover: {
      flex: 1,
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
