import { SOURCE_URL, plural } from '@pairbasket/shared';
import {
  ArrowLeft,
  ChevronRight,
  HardDrive,
  KeyRound,
  MapPin,
  Plug,
  Shapes,
  SlidersHorizontal,
  Smartphone,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ThemePreference } from '../../hooks/useTheme.js';
import {
  useAreaList,
  useBackups,
  useCategoryList,
  useDeviceList,
  useMeta,
  usePhoneKeys,
  useServerSettings,
  useTagList,
  useTrash,
} from '../../lib/queries.js';
import type { SettingsSection } from '../../lib/settingsRoute.js';
import { Button, TextButton, linkClass } from '../Button.js';
import { cardClass } from '../Card.js';
import { Notice } from '../Notice.js';
import { ApiKeySection } from './ApiKeySection.js';
import { BackupsSection } from './BackupsSection.js';
import { GeneralSection } from './GeneralSection.js';
import { IntegrationsSection } from './IntegrationsSection.js';
import { findIntegration } from './integrations/catalog.js';
import { NamedListSection } from './NamedListSection.js';
import { PhonesSection } from './PhonesSection.js';
import { TagsSection } from './TagsSection.js';
import { TrashSection } from './TrashSection.js';
import { useBanner } from './useBanner.js';

interface SettingsPageProps {
  /** Light, dark, or following the device: kept in this browser. */
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  /** The section on show; null lists the sections on a phone and shows General on wider screens. */
  section: SettingsSection | null;
  /** A page within the section, such as one integration; null for the section itself. */
  page: string | null;
  /** A subpage within a page, such as Home Assistant's sync screen; null for the page itself. */
  subpage?: string | null;
  /** Moves to a section, or back to the list (null). */
  onNavigate: (
    section: SettingsSection | null,
    page?: string,
    subpage?: string,
    options?: { replace?: boolean }
  ) => void;
  /** Back to the devices. */
  onClose: () => void;
}

const SECTIONS: { key: SettingsSection; label: string; icon: ReactNode; intro?: string }[] = [
  { key: 'general', label: 'General', icon: <SlidersHorizontal className="w-4 h-4" /> },
  {
    key: 'areas',
    label: 'Areas',
    icon: <MapPin className="w-4 h-4" />,
    intro: 'Where devices are: rooms and spaces. Deleting an area keeps its devices; they become unassigned.',
  },
  {
    key: 'categories',
    label: 'Categories',
    icon: <Shapes className="w-4 h-4" />,
    intro: 'What kind of device each is, such as Lights or Sensors.',
  },
  {
    key: 'tags',
    label: 'Tags',
    icon: <TagIcon className="w-4 h-4" />,
    intro:
      'Tags are added on a device as you type. Rename one to fix it everywhere; renaming onto another tag merges the two.',
  },
  {
    key: 'backups',
    label: 'Backups',
    icon: <HardDrive className="w-4 h-4" />,
    intro: 'The server makes backups on its own. You can also download a copy, or restore from one.',
  },
  {
    key: 'integrations',
    label: 'Integrations',
    icon: <Plug className="w-4 h-4" />,
    intro: 'Bring codes in from your other smart-home tools, and see how PairBasket works with them.',
  },
  { key: 'trash', label: 'Trash', icon: <Trash2 className="w-4 h-4" /> },
  {
    key: 'phones',
    label: 'Mobile app',
    icon: <Smartphone className="w-4 h-4" />,
    intro:
      'The PairBasket app on iPhone, iPad and Android. Each phone or tablet connects with a one-time QR and gets a key of its own, so you can disconnect one without affecting the others.',
  },
  {
    key: 'api',
    label: 'API key',
    icon: <KeyRound className="w-4 h-4" />,
    intro:
      'The server’s own key, for scripts and integrations, and for unlocking the web app in a browser. The mobile app doesn’t use it.',
  },
];

/**
 * Settings as a page of its own: a list of sections beside (or, on a phone, before) the one
 * on show. Each section is its own component in this folder; this holds what several of them
 * share (the server's settings, its backups, phones and Trash, for the counts beside each
 * section) and the message at the top.
 */
export function SettingsPage({
  theme,
  onThemeChange,
  section,
  page,
  subpage = null,
  onNavigate,
  onClose,
}: SettingsPageProps) {
  // Wider screens always show a section; a phone shows the list until one is chosen.
  const shown: SettingsSection = section ?? 'general';
  const banner = useBanner();
  const areas = useAreaList();
  const categories = useCategoryList();
  const tags = useTagList();
  // Live devices, to say how many an area or category delete will affect.
  const devices = useDeviceList();
  const trashRetentionDays = useMeta().data?.trashRetentionDays ?? 30;
  // The sections read these themselves; here they give the counts beside each section.
  const settingsQuery = useServerSettings();
  const backups = useBackups().data;
  const trash = useTrash().data;
  // None for a server from before phone keys (its list fails).
  const phones = usePhoneKeys().data;
  const { clear } = banner;
  const routeKey = `${section ?? ''}/${page ?? ''}/${subpage ?? ''}`;
  const [prevRouteKey, setPrevRouteKey] = useState(routeKey);
  if (routeKey !== prevRouteKey) {
    setPrevRouteKey(routeKey);
    clear();
  }

  /** A banner belongs to the section it came from. */
  const go = (
    next: SettingsSection | null,
    nextPage?: string,
    nextSubpage?: string,
    options?: { replace?: boolean }
  ) => {
    clear();
    onNavigate(next, nextPage, nextSubpage, options);
  };

  const counts: Partial<Record<SettingsSection, number>> = {
    areas: areas.length,
    categories: categories.length,
    tags: tags.length,
    // Backups that can be restored from; failed runs and removed files are listed but not counted.
    ...(backups ? { backups: backups.filter((b) => b.available).length } : {}),
    ...(trash ? { trash: trash.length } : {}),
    ...(phones ? { phones: phones.length } : {}),
  };
  const current = SECTIONS.find((s) => s.key === shown)!;
  // A page within the section, when the address names one that exists: it takes the heading.
  const integration = shown === 'integrations' ? findIntegration(page) : undefined;
  const haConnected = Boolean(settingsQuery.data?.homeAssistant?.url && settingsQuery.data.homeAssistant.hasToken);
  const inHomeAssistantSync = integration?.key === 'home-assistant' && subpage === 'sync' && haConnected;
  const heading = integration ?? current;
  const headingTitle = inHomeAssistantSync ? 'Match & sync with Home Assistant' : heading.label;
  const headingIntro = inHomeAssistantSync ? undefined : heading.intro;

  return (
    <main className="no-print flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5">
      <div className="flex items-center gap-3 mb-5">
        <Button onClick={onClose} variant="secondary" size="sm">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Devices</span>
        </Button>
        <h2 className="text-lg font-semibold">Settings</h2>
      </div>

      <div className="md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8 md:items-start">
        {/* A phone shows this list until a section is chosen; wider screens keep it beside the section. */}
        <nav aria-label="Settings sections" className={`${section ? 'hidden md:block' : 'block'} md:sticky md:top-20`}>
          <ul
            className={`${cardClass} divide-y divide-line overflow-hidden md:rounded-none md:border-0 md:bg-transparent md:dark:bg-transparent md:divide-y-0 md:space-y-0.5`}>
            {SECTIONS.map((s) => {
              const active = shown === s.key;
              return (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => go(s.key)}
                    aria-current={section === s.key ? 'page' : undefined}
                    // The ring sits inside: the list clips anything outside its rounded edge.
                    className={`w-full flex items-center gap-3 px-4 py-3 md:px-3 md:py-2 md:rounded-lg text-sm text-left cursor-pointer focus-visible:-outline-offset-2 ${
                      active
                        ? // On a phone's list nothing is chosen yet, so only wider screens mark it.
                          `${section ? 'bg-brand-500/10 text-brand-600 dark:text-brand-400' : ''} md:bg-brand-500/10 md:text-brand-600 md:dark:text-brand-400 font-medium`
                        : 'text-control hover:bg-subtle'
                    }`}>
                    <span className={active ? '' : 'text-slate-400'}>{s.icon}</span>
                    <span className="flex-1">{s.label}</span>
                    {counts[s.key] !== undefined && (
                      <span className="text-xs text-slate-400 tabular-nums">{counts[s.key]}</span>
                    )}
                    <ChevronRight className="w-4 h-4 text-slate-400 md:hidden" />
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 px-1 md:px-3 text-xs leading-relaxed text-muted">
            PairBasket is open source under the{' '}
            <a
              href="https://www.apache.org/licenses/LICENSE-2.0"
              target="_blank"
              rel="noreferrer"
              className={linkClass}>
              Apache License 2.0
            </a>
            .{' '}
            <a href={SOURCE_URL} target="_blank" rel="noreferrer" className={linkClass}>
              Source code
            </a>
            {' · '}
            <a href="/licenses.txt" target="_blank" rel="noreferrer" className={linkClass}>
              Open source licenses
            </a>
          </p>
        </nav>

        <section
          aria-labelledby="settings-section-title"
          className={`${section ? 'block' : 'hidden md:block'} min-w-0 space-y-4 text-xs`}>
          {inHomeAssistantSync ? (
            <TextButton onClick={() => go(shown, integration.key)} className="-ml-1 px-1 py-1 text-sm">
              <ArrowLeft className="size-4" />
              <span>{integration.label}</span>
            </TextButton>
          ) : integration ? (
            // Back to the section's own list, on every screen size.
            <TextButton onClick={() => go(shown)} className="-ml-1 px-1 py-1 text-sm">
              <ArrowLeft className="w-4 h-4" />
              <span>{current.label}</span>
            </TextButton>
          ) : (
            <TextButton onClick={() => go(null)} className="md:hidden -ml-1 px-1 py-1 text-sm">
              <ArrowLeft className="w-4 h-4" />
              <span>All settings</span>
            </TextButton>
          )}
          <div className="space-y-1">
            <h3 id="settings-section-title" className="text-base font-semibold">
              {headingTitle}
            </h3>
            {headingIntro && <p className="text-muted">{headingIntro}</p>}
          </div>

          {settingsQuery.error && (
            <Notice>
              Couldn’t load the server’s settings
              {settingsQuery.error.message ? `: ${settingsQuery.error.message}` : '.'}
            </Notice>
          )}
          {(banner.message || banner.error) && (
            <div className="sticky top-18 z-30 rounded-lg bg-surface shadow-sm">
              {banner.message && (
                <Notice tone="success" className="flex items-center justify-between gap-2">
                  <span className="min-w-0">{banner.message}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    {banner.action && (
                      <TextButton onClick={() => void banner.action!.onAction()}>{banner.action.label}</TextButton>
                    )}
                    <button
                      type="button"
                      onClick={banner.clear}
                      aria-label="Dismiss"
                      className="shrink-0 cursor-pointer rounded p-0.5 text-current/70 transition-colors hover:text-current">
                      <X aria-hidden="true" className="size-3.5" />
                    </button>
                  </span>
                </Notice>
              )}
              {banner.error && (
                <Notice className="flex items-center justify-between gap-2">
                  <span className="min-w-0">{banner.error}</span>
                  <button
                    type="button"
                    onClick={banner.clear}
                    aria-label="Dismiss"
                    className="shrink-0 cursor-pointer rounded p-0.5 text-current/70 transition-colors hover:text-current">
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                </Notice>
              )}
            </div>
          )}

          {shown === 'general' && <GeneralSection theme={theme} onThemeChange={onThemeChange} />}
          {shown === 'areas' && (
            <NamedListSection
              items={areas}
              one="area"
              placeholder="Area name (e.g., Home Office)"
              describeDelete={(area) => {
                const affected = devices.filter((d) => d.areaId === area.id).length;
                return affected > 0
                  ? `${plural(affected, 'device')} in it will become unassigned. The devices themselves are kept.`
                  : 'No devices are in this area.';
              }}
              kind="areas"
              banner={banner}
            />
          )}
          {shown === 'categories' && (
            <NamedListSection
              items={categories}
              one="category"
              placeholder="New category name"
              describeDelete={(category) => {
                const affected = devices.filter((d) => d.categoryId === category.id).length;
                return affected > 0
                  ? `${plural(affected, 'device')} will lose this category. The devices themselves are kept.`
                  : 'No devices use this category.';
              }}
              kind="categories"
              banner={banner}
            />
          )}
          {shown === 'tags' && <TagsSection banner={banner} />}
          {shown === 'backups' && <BackupsSection runAction={banner.runAction} setMessage={banner.setMessage} />}
          {shown === 'integrations' && (
            <IntegrationsSection
              banner={banner}
              page={integration?.key ?? null}
              subpage={subpage ?? null}
              onOpen={(key, nextSubpage, options) => go('integrations', key, nextSubpage, options)}
            />
          )}
          {shown === 'trash' && <TrashSection retentionDays={trashRetentionDays} banner={banner} />}
          {shown === 'phones' && <PhonesSection banner={banner} />}
          {shown === 'api' && <ApiKeySection banner={banner} />}
        </section>
      </div>
    </main>
  );
}
