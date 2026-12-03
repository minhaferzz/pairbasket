import {
  SOURCE_URL,
  plural,
  type Area,
  type BackupLogItem,
  type Category,
  type Device,
  type PhoneKey,
  type SettingsResponse,
  type Tag,
  type TrashedDevice,
} from '@pairbasket/shared';
import {
  ArrowLeft,
  ChevronRight,
  HardDrive,
  KeyRound,
  MapPin,
  Shapes,
  SlidersHorizontal,
  Smartphone,
  Tag as TagIcon,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ThemePreference } from '../../hooks/useTheme.js';
import { api } from '../../lib/api.js';
import type { SettingsSection } from '../../lib/settingsRoute.js';
import { Button, TextButton } from '../Button.js';
import { cardClass } from '../Card.js';
import { Notice } from '../Notice.js';
import { ApiKeySection } from './ApiKeySection.js';
import { BackupsSection } from './BackupsSection.js';
import { GeneralSection } from './GeneralSection.js';
import { NamedListSection } from './NamedListSection.js';
import { PhonesSection } from './PhonesSection.js';
import { TagsSection } from './TagsSection.js';
import { TrashSection } from './TrashSection.js';
import { useBanner } from './useBanner.js';

interface SettingsPageProps {
  areas: Area[];
  categories: Category[];
  tags: Tag[];
  /** Live devices, used to show how many an area/category/tag delete will affect. */
  devices: Device[];
  trashRetentionDays: number;
  /** Light, dark, or following the device: kept in this browser. */
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  /** The section on show; null lists the sections on a phone and shows General on wider screens. */
  section: SettingsSection | null;
  /** Moves to a section, or back to the list (null). */
  onNavigate: (section: SettingsSection | null) => void;
  /** Back to the devices. */
  onClose: () => void;
  onChanged: () => void;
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
  { key: 'trash', label: 'Trash', icon: <Trash2 className="w-4 h-4" /> },
  {
    key: 'phones',
    label: 'Phones',
    icon: <Smartphone className="w-4 h-4" />,
    intro:
      'The PairBasket app on iPhone and Android. Each phone connects with a one-time QR and gets a key of its own, so you can disconnect one without affecting the others.',
  },
  {
    key: 'api',
    label: 'API key',
    icon: <KeyRound className="w-4 h-4" />,
    intro:
      'The server’s own key, for scripts and integrations, and for unlocking the web app in a browser. Phones don’t use it.',
  },
];

const linkClass = 'underline hover:text-brand-600 dark:hover:text-brand-400';

/**
 * Settings as a page of its own: a list of sections beside (or, on a phone, before) the one
 * on show. Each section is its own component in this folder; this holds what several of them
 * share (the server's settings, its backups, phones and Trash, for the counts beside each
 * section) and the message at the top.
 */
export function SettingsPage({
  areas,
  categories,
  tags,
  devices,
  trashRetentionDays,
  theme,
  onThemeChange,
  section,
  onNavigate,
  onClose,
  onChanged,
}: SettingsPageProps) {
  // Wider screens always show a section; a phone shows the list until one is chosen.
  const shown: SettingsSection = section ?? 'general';
  const banner = useBanner();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [backups, setBackups] = useState<BackupLogItem[]>([]);
  const [trashItems, setTrashItems] = useState<TrashedDevice[] | null>(null);
  const [phones, setPhones] = useState<PhoneKey[] | null>(null);

  const { setError, clear } = banner;
  /** Loads what the sections share. State is set in each request's callbacks, once it answers. */
  const loadData = useCallback(
    () =>
      Promise.all([
        Promise.all([api.getSettings(), api.listBackups()]).then(
          ([s, b]) => {
            setSettings(s);
            setBackups(b);
          },
          (err: unknown) =>
            setError(
              `Couldn’t load the server’s settings${err instanceof Error && err.message ? `: ${err.message}` : '.'}`
            )
        ),
        // A server from before phone keys has no list; the card stays hidden.
        api.listPhoneKeys().then(setPhones, () => setPhones(null)),
        // For the count beside Trash. Trash itself loads again, with errors shown, when opened.
        api.listTrash().then(setTrashItems, () => undefined),
      ]).then(() => undefined),
    [setError]
  );
  const reloadTrash = useCallback(() => api.listTrash().then(setTrashItems), []);

  useEffect(() => {
    void loadData();
  }, [loadData]);
  useEffect(() => {
    if (shown !== 'trash') return;
    api
      .listTrash()
      .then(setTrashItems, (err: unknown) =>
        setError(err instanceof Error && err.message ? err.message : 'Could not load Trash')
      );
  }, [shown, setError]);

  /** A banner belongs to the section it came from. */
  const go = (next: SettingsSection | null) => {
    clear();
    onNavigate(next);
  };

  const counts: Partial<Record<SettingsSection, number>> = {
    areas: areas.length,
    categories: categories.length,
    tags: tags.length,
    // Backups that can be restored from; failed runs and removed files are listed but not counted.
    backups: backups.filter((b) => b.available).length,
    ...(trashItems ? { trash: trashItems.length } : {}),
    ...(phones ? { phones: phones.length } : {}),
  };
  const current = SECTIONS.find((s) => s.key === shown)!;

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
          <TextButton onClick={() => go(null)} className="md:hidden -ml-1 px-1 py-1 text-sm">
            <ArrowLeft className="w-4 h-4" />
            <span>All settings</span>
          </TextButton>
          <div className="space-y-1">
            <h3 id="settings-section-title" className="text-base font-semibold">
              {current.label}
            </h3>
            {current.intro && <p className="text-muted">{current.intro}</p>}
          </div>

          {banner.message && <Notice tone="success">{banner.message}</Notice>}
          {banner.error && <Notice>{banner.error}</Notice>}

          {shown === 'general' && (
            <GeneralSection
              theme={theme}
              onThemeChange={onThemeChange}
              settings={settings}
              setSettings={setSettings}
              banner={banner}
            />
          )}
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
              create={(name) => api.createArea({ name })}
              rename={(id, name) => api.updateArea(id, { name })}
              remove={(id) => api.deleteArea(id)}
              banner={banner}
              onChanged={onChanged}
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
              create={(name) => api.createCategory({ name })}
              rename={(id, name) => api.updateCategory(id, { name })}
              remove={(id) => api.deleteCategory(id)}
              banner={banner}
              onChanged={onChanged}
            />
          )}
          {shown === 'tags' && <TagsSection tags={tags} devices={devices} banner={banner} onChanged={onChanged} />}
          {shown === 'backups' && (
            <BackupsSection
              settings={settings}
              backups={backups}
              onBackupsChanged={loadData}
              runAction={banner.runAction}
              setMessage={banner.setMessage}
              onChanged={onChanged}
            />
          )}
          {shown === 'trash' && (
            <TrashSection
              items={trashItems}
              retentionDays={trashRetentionDays}
              reload={reloadTrash}
              banner={banner}
              onChanged={onChanged}
            />
          )}
          {shown === 'phones' && <PhonesSection phones={phones} setPhones={setPhones} banner={banner} />}
          {shown === 'api' && <ApiKeySection settings={settings} setSettings={setSettings} banner={banner} />}
        </section>
      </div>
    </main>
  );
}
