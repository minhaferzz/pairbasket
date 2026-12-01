import { useEffect, useState } from 'react';

export type ThemePreference = 'dark' | 'light' | 'system';

/** Also read by the inline script in index.html, which applies the theme before first paint. */
// Still named after MatterVault, PairBasket's old name: renaming it would forget
// everyone's chosen theme.
export const THEME_STORAGE_KEY = 'mattervault-theme';
const STORAGE_KEY = THEME_STORAGE_KEY;

/** The saved preference, or null when none is saved or storage is unavailable. */
export function readStoredTheme(): ThemePreference | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'dark' || saved === 'light' || saved === 'system' ? saved : null;
  } catch {
    return null;
  }
}

function resolveIsDark(pref: ThemePreference): boolean {
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() => readStoredTheme() ?? 'system');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // Storage blocked (e.g. private mode): the theme still applies for this visit.
    }
    const apply = () => {
      const dark = resolveIsDark(preference);
      document.documentElement.classList.toggle('dark', dark);
      // Scrollbars and form controls follow too (index.html sets this before first paint).
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    };
    apply();

    if (preference === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [preference]);

  const cycleTheme = () => {
    setPreference((prev) => (prev === 'dark' ? 'light' : prev === 'light' ? 'system' : 'dark'));
  };

  return { preference, setPreference, cycleTheme };
}
