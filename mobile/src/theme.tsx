import type { Protocol } from '@mattervault/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, useColorScheme } from 'react-native';

import { loadPrefs, savePrefs, type ThemePreference } from '@/lib/storage';

/**
 * The web app's two palettes, so a code looks the same in the browser, on the phone and on
 * the Print sheet. Values match the Tailwind colors the web app uses in each theme.
 */
const dark = {
  background: '#0b0f18',
  backgroundDeep: '#05070b',
  surface: '#121826',
  surfaceRaised: '#1a2234',
  /** Behind a white sticker label, so its edge shows. */
  tray: '#121826',
  menu: '#1c2538',
  menuPressed: '#2a3550',
  border: '#263148',
  borderStrong: '#334061',
  text: '#f1f5f9',
  textSoft: '#cbd5e1',
  textMuted: '#94a3b8',
  textFaint: '#64748b',
  blue: '#2563eb',
  blueText: '#60a5fa',
  blueTint: 'rgba(59,130,246,0.15)',
  blueBorder: '#3b82f6',
  green: '#34d399',
  greenTint: 'rgba(52,211,153,0.15)',
  amber: '#fbbf24',
  amberTint: 'rgba(245,158,11,0.15)',
  red: '#f87171',
  redTint: 'rgba(239,68,68,0.12)',
  switchOff: '#39404f',
  backdrop: 'rgba(0,0,0,0.55)',
  ripple: 'rgba(255,255,255,0.12)',
};

export type Colors = typeof dark;

const light: Colors = {
  background: '#f8fafc',
  backgroundDeep: '#f1f5f9',
  surface: '#ffffff',
  surfaceRaised: '#f1f5f9',
  tray: '#f1f5f9',
  menu: '#ffffff',
  menuPressed: '#f1f5f9',
  border: '#e2e8f0',
  borderStrong: '#cbd5e1',
  text: '#0f172a',
  textSoft: '#334155',
  textMuted: '#64748b',
  textFaint: '#94a3b8',
  blue: '#2563eb',
  blueText: '#2563eb',
  blueTint: 'rgba(59,130,246,0.12)',
  blueBorder: '#3b82f6',
  green: '#059669',
  greenTint: 'rgba(16,185,129,0.12)',
  amber: '#b45309',
  amberTint: 'rgba(245,158,11,0.15)',
  red: '#dc2626',
  redTint: 'rgba(239,68,68,0.10)',
  switchOff: '#cbd5e1',
  backdrop: 'rgba(15,23,42,0.35)',
  ripple: 'rgba(15,23,42,0.08)',
};

export const palettes = { dark, light } as const;

/** The protocol badges (MATTER / HOMEKIT / Z-WAVE), as on the web app's cards in each theme. */
const badges = {
  dark: {
    matter: { text: '#6ee7b7', background: 'rgba(16,185,129,0.15)' },
    homekit: { text: '#fdba74', background: 'rgba(249,115,22,0.15)' },
    zwave: { text: '#d8b4fe', background: 'rgba(168,85,247,0.2)' },
  },
  light: {
    matter: { text: '#065f46', background: '#d1fae5' },
    homekit: { text: '#9a3412', background: '#ffedd5' },
    zwave: { text: '#6b21a8', background: '#f3e8ff' },
  },
} as const;

export const BADGE_LABELS: Record<Protocol, string> = { matter: 'MATTER', homekit: 'HOMEKIT', zwave: 'Z-WAVE' };

/** Colors that are the same in both themes: the sticker label is always white paper. */
export const fixed = { ink: '#0f172a', paper: '#ffffff' } as const;

export const fonts = {
  mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
};

interface ThemeValue {
  scheme: 'light' | 'dark';
  colors: Colors;
  badges: (typeof badges)['dark' | 'light'];
  preference: ThemePreference;
  setPreference: (p: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeValue | null>(null);

/** Follows the phone's appearance unless Settings says Dark or Light, like the web app. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPref] = useState<ThemePreference>('system');

  useEffect(() => {
    void loadPrefs().then((p) => setPref(p.theme));
  }, []);

  const setPreference = useCallback((p: ThemePreference) => {
    setPref(p);
    void savePrefs({ theme: p });
  }, []);

  const value = useMemo<ThemeValue>(() => {
    const scheme = preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference;
    return { scheme, colors: palettes[scheme], badges: badges[scheme], preference, setPreference };
  }, [preference, system, setPreference]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside ThemeProvider');
  return value;
}

/** Styles built from the current palette, rebuilt only when the theme changes. */
export function useStyles<T>(factory: (colors: Colors) => T): T {
  const { colors } = useTheme();
  return useMemo(() => factory(colors), [factory, colors]);
}
