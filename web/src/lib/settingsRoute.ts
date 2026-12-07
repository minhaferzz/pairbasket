import { useCallback, useEffect, useState } from 'react';

/** The Settings page's sections, in the order they're listed. */
export const SETTINGS_SECTIONS = [
  'general',
  'areas',
  'categories',
  'tags',
  'backups',
  'integrations',
  'trash',
  'phones',
  'api',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * Where the app is: `null` is the vault; `{ section: null }` is Settings with no section
 * chosen (phones list the sections; wider screens show the first, General). `page` is a page
 * within a section, such as one integration in Integrations; the section decides which exist.
 */
export type SettingsView = { section: SettingsSection | null; page?: string; subpage?: string } | null;

const PREFIX = '#settings';

/**
 * `#settings` → the section list, `#settings/trash` → Trash, `#settings/integrations/zwave-js-ui`
 * → a page within Integrations, `#settings/integrations/home-assistant/sync` → a subpage within it,
 * anything else → the vault.
 */
export function parseSettingsHash(hash: string): SettingsView {
  if (hash !== PREFIX && !hash.startsWith(`${PREFIX}/`)) return null;
  const name = hash.slice(PREFIX.length + 1);
  if (!name) return { section: null };
  const [sectionName = '', page, subpage] = name.split('/');
  if (!(SETTINGS_SECTIONS as readonly string[]).includes(sectionName)) return { section: null };
  const section = sectionName as SettingsSection;
  return {
    section,
    ...(page ? { page } : {}),
    ...(page && subpage ? { subpage } : {}),
  };
}

export function settingsHash(view: SettingsView): string {
  if (!view) return '';
  if (!view.section) return PREFIX;
  if (view.page && view.subpage) return `${PREFIX}/${view.section}/${view.page}/${view.subpage}`;
  return view.page ? `${PREFIX}/${view.section}/${view.page}` : `${PREFIX}/${view.section}`;
}

/**
 * Settings is a page with its own address, so the browser's Back button leaves it, and a
 * link such as `#settings/trash` opens Trash directly. Each move is a history entry.
 */
export function useSettingsRoute(): [SettingsView, (view: SettingsView, options?: { replace?: boolean }) => void] {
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

  const navigate = useCallback((next: SettingsView, options?: { replace?: boolean }) => {
    const hash = settingsHash(next);
    if (hash !== window.location.hash) {
      const url = `${window.location.pathname}${window.location.search}${hash}`;
      if (options?.replace) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
    setView(next);
  }, []);

  return [view, navigate];
}
