import { useCallback, useEffect, useState } from 'react';

/** The Settings page's sections, in the order they're listed. */
export const SETTINGS_SECTIONS = [
  'general',
  'areas',
  'categories',
  'tags',
  'backups',
  'trash',
  'phones',
  'api',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * Where the app is: `null` is the vault; `{ section: null }` is Settings with no section
 * chosen (phones list the sections; wider screens show the first, General).
 */
export type SettingsView = { section: SettingsSection | null } | null;

const PREFIX = '#settings';

/** `#settings` → the section list, `#settings/trash` → Trash, anything else → the vault. */
export function parseSettingsHash(hash: string): SettingsView {
  if (hash !== PREFIX && !hash.startsWith(`${PREFIX}/`)) return null;
  const name = hash.slice(PREFIX.length + 1);
  if (!name) return { section: null };
  return { section: (SETTINGS_SECTIONS as readonly string[]).includes(name) ? (name as SettingsSection) : null };
}

export function settingsHash(view: SettingsView): string {
  if (!view) return '';
  return view.section ? `${PREFIX}/${view.section}` : PREFIX;
}

/**
 * Settings is a page with its own address, so the browser's Back button leaves it, and a
 * link such as `#settings/trash` opens Trash directly. Each move is a history entry.
 */
export function useSettingsRoute(): [SettingsView, (view: SettingsView) => void] {
  const [view, setView] = useState<SettingsView>(() => parseSettingsHash(window.location.hash));

  useEffect(() => {
    const sync = () => setView(parseSettingsHash(window.location.hash));
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  const navigate = useCallback((next: SettingsView) => {
    const hash = settingsHash(next);
    if (hash !== window.location.hash) {
      window.history.pushState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    }
    setView(next);
  }, []);

  return [view, navigate];
}
