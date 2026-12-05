import type { Protocol } from '@pairbasket/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';

import { loadPrefs, savePrefs, type ThemePreference } from '@/lib/storage';

/**
 * The greys, as on the web app (web/src/index.css): `night` for dark mode's surfaces and
 * `slate` for text, borders and light mode. Both sets have the same lightness; the tinted one
 * leans faintly green, like the logo. Switch GREYS to 'neutral' for plain greys.
 */
type Scale = Record<number, string>;
const GREY_SETS: Record<'tinted' | 'neutral', { night: Scale; slate: Scale }> = {
  tinted: {
    night: {
      500: '#4f5550',
      600: '#3b423c',
      650: '#2c302c',
      700: '#252925',
      750: '#212521',
      800: '#1d211d',
      850: '#161916',
      900: '#0a0d0a',
      950: '#040604',
    },
    slate: {
      50: '#f8fbf9',
      100: '#f2f5f3',
      200: '#e2e6e2',
      300: '#d2d6d2',
      400: '#9da49e',
      500: '#6d746e',
      600: '#4f5550',
      700: '#3b423c',
      800: '#252925',
      900: '#161916',
    },
  },
  neutral: {
    night: {
      500: '#52525b',
      600: '#3f3f46',
      650: '#2e2e33',
      700: '#27272a',
      750: '#232327',
      800: '#1f1f23',
      850: '#18181b',
      900: '#0c0c0e',
      950: '#050506',
    },
    slate: {
      50: '#fafafa',
      100: '#f4f4f5',
      200: '#e4e4e7',
      300: '#d4d4d8',
      400: '#a1a1aa',
      500: '#71717a',
      600: '#52525b',
      700: '#3f3f46',
      800: '#27272a',
      900: '#18181b',
    },
  },
};
const GREYS: keyof typeof GREY_SETS = 'tinted';
const { night, slate } = GREY_SETS[GREYS];

/**
 * The web app's two palettes, so a code looks the same in the browser, on the phone and on
 * the Print sheet. The accent is PairBasket green, one step darker than the logo's #16a34a
 * so white text on a filled button stays readable.
 */
const dark = {
  background: night[900],
  backgroundDeep: night[950],
  surface: night[850],
  surfaceRaised: night[800],
  /** Behind a white sticker label, so its edge shows. */
  tray: night[850],
  menu: night[750],
  menuPressed: night[650],
  border: night[700],
  borderStrong: night[600],
  text: slate[100],
  textSoft: slate[300],
  textMuted: slate[400],
  textFaint: slate[500],
  accent: '#15803d',
  /** Text and icons on the accent colour (a primary button, a selected segment). */
  onAccent: '#ffffff',
  accentText: '#22c55e',
  accentTint: 'rgba(22,163,74,0.15)',
  accentBorder: '#16a34a',
  green: '#34d399',
  greenTint: 'rgba(52,211,153,0.15)',
  amber: '#fbbf24',
  amberTint: 'rgba(245,158,11,0.15)',
  red: '#f87171',
  redTint: 'rgba(239,68,68,0.12)',
  switchOff: night[500],
  backdrop: 'rgba(0,0,0,0.55)',
  ripple: 'rgba(255,255,255,0.12)',
};

export type Colors = typeof dark;

const light: Colors = {
  background: slate[50],
  backgroundDeep: slate[100],
  surface: '#ffffff',
  surfaceRaised: slate[100],
  tray: slate[100],
  menu: '#ffffff',
  menuPressed: slate[100],
  border: slate[200],
  borderStrong: slate[300],
  text: slate[900],
  textSoft: slate[700],
  textMuted: slate[500],
  textFaint: slate[400],
  accent: '#15803d',
  onAccent: '#ffffff',
  accentText: '#15803d',
  accentTint: 'rgba(22,163,74,0.12)',
  accentBorder: '#16a34a',
  green: '#059669',
  greenTint: 'rgba(16,185,129,0.12)',
  amber: '#b45309',
  amberTint: 'rgba(245,158,11,0.15)',
  red: '#dc2626',
  redTint: 'rgba(239,68,68,0.10)',
  switchOff: slate[300],
  backdrop: 'rgba(0,0,0,0.35)',
  ripple: 'rgba(0,0,0,0.08)',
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

/**
 * The protocol colours on white paper, in either theme: the card's thumbnail tile, which is
 * white for its QR code, and the sticker label.
 */
export const paperBadges = badges.light;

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

  // Light or Dark in Settings applies to the whole app, not just its own colors: the status
  // bar, alerts, menus and the keyboard follow it too. Without this, iOS draws the status bar
  // for the phone's own appearance (dark text on a dark screen with Dark here and Light there).
  useEffect(() => {
    Appearance.setColorScheme(preference === 'system' ? 'auto' : preference);
  }, [preference]);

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

/**
 * For a screen that is dark in either theme (Flip through): the components inside it, such as
 * chips, take the dark palette too, rather than dark text on its black background.
 */
export function DarkTheme({ children }: { children: ReactNode }) {
  const outer = useTheme();
  const value = useMemo<ThemeValue>(
    () => ({ ...outer, scheme: 'dark', colors: palettes.dark, badges: badges.dark }),
    [outer]
  );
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
