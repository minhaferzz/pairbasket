import type { Category, Device, Area, Tag } from '@pairbasket/shared';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  HardDrive,
  KeyRound,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Shapes,
  SlidersHorizontal,
  Smartphone,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type BackupLogItem, type PhoneKey, type SettingsState, type TrashedDevice } from '../lib/api.js';
import type { ThemePreference } from '../hooks/useTheme.js';
import type { SettingsSection } from '../lib/settingsRoute.js';
import { BackupsSection } from './BackupsSection.js';
import { CopyField } from './CopyField.js';
import { connectLink, isPhoneBrowser } from '../lib/connectLink.js';
import { Switch } from './Switch.js';
import { QrDisplay } from './QrDisplay.js';
import { useConfirm } from './Confirm.js';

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

/** Where PairBasket's source lives (also in the README and the store listing). */
const SOURCE_URL = 'https://github.com/minhaferzz/pairbasket';

const SECTIONS: { key: SettingsSection; label: string; icon: ReactNode; intro?: string }[] = [
  {
    key: 'general',
    label: 'General',
    icon: <SlidersHorizontal className="w-4 h-4" />,
  },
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

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function describeDevice(d: Device): string {
  return d.name?.trim() || d.model || d.manufacturer || d.codes[0]?.manualCode || 'Unnamed device';
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/**
 * Settings as a page of its own: a list of sections beside (or, on a phone, before) the one
 * on show. Each section keeps the controls it had when Settings was a dialog.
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
  const confirm = useConfirm();
  // Wider screens always show a section; a phone shows the list until one is chosen.
  const shown: SettingsSection = section ?? 'general';
  const [newArea, setNewArea] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [editingArea, setEditingArea] = useState<{ id: string; name: string } | null>(null);
  const [editingCategory, setEditingCategory] = useState<{ id: string; name: string } | null>(null);
  const [editingTag, setEditingTag] = useState<{ id: string; name: string } | null>(null);

  const [settings, setSettings] = useState<SettingsState | null>(null);
  const [backups, setBackups] = useState<BackupLogItem[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [trashItems, setTrashItems] = useState<TrashedDevice[] | null>(null);
  const [phones, setPhones] = useState<PhoneKey[] | null>(null);

  /**
   * Every action on this page goes through here, so a failed request always surfaces
   * in the page's error banner instead of becoming an unhandled rejection.
   */
  const runAction = async (fallback: string, fn: () => Promise<void>) => {
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : fallback);
    }
  };

  const loadTrash = () =>
    runAction('Could not load Trash', async () => {
      setTrashItems(await api.listTrash());
    });

  useEffect(() => {
    if (shown === 'trash') void loadTrash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  /** A banner belongs to the section it came from. */
  const go = (next: SettingsSection | null) => {
    setMessage(null);
    setError(null);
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

  const handleDeleteArea = async (area: Area) => {
    const affected = devices.filter((d) => d.areaId === area.id).length;
    const confirmed = await confirm({
      title: `Delete the area “${area.name}”?`,
      message:
        affected > 0
          ? `${plural(affected, 'device')} in it will become unassigned. The devices themselves are kept.`
          : 'No devices are in this area.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    void runAction('Failed to delete area', async () => {
      await api.deleteArea(area.id);
      onChanged();
    });
  };

  const handleDeleteCategory = async (category: Category) => {
    const affected = devices.filter((d) => d.categoryId === category.id).length;
    const confirmed = await confirm({
      title: `Delete the category “${category.name}”?`,
      message:
        affected > 0
          ? `${plural(affected, 'device')} will lose this category. The devices themselves are kept.`
          : 'No devices use this category.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    void runAction('Failed to delete category', async () => {
      await api.deleteCategory(category.id);
      onChanged();
    });
  };

  const tagCount = (tag: Tag) => devices.filter((d) => d.tags.some((t) => t.id === tag.id)).length;

  /** Renames a tag. Onto another tag's name it merges the two, which asks first. */
  const handleRenameTag = async (tag: Tag, raw: string) => {
    const name = raw.trim();
    if (!name || name === tag.name) {
      setEditingTag(null);
      return;
    }
    const target = tags.find((t) => t.id !== tag.id && t.name.toLowerCase() === name.toLowerCase());
    if (
      target &&
      !(await confirm({
        title: `Merge “${tag.name}” into “${target.name}”?`,
        message: `${plural(tagCount(tag), 'device')} tagged “${tag.name}” will be tagged “${target.name}” instead, and “${tag.name}” goes away.`,
        confirmLabel: 'Merge',
      }))
    ) {
      return;
    }
    void runAction('Failed to rename tag', async () => {
      const res = await api.renameTag(tag.id, name);
      setEditingTag(null);
      setMessage(res.merged ? `Merged “${tag.name}” into “${res.name}”.` : `Renamed “${tag.name}” to “${res.name}”.`);
      onChanged();
    });
  };

  const handleDeleteTag = async (tag: Tag) => {
    const affected = devices.filter((d) => d.tags.some((t) => t.id === tag.id)).length;
    const confirmed = await confirm({
      title: `Delete the tag “${tag.name}”?`,
      message: affected > 0 ? `It will be removed from ${plural(affected, 'device')}.` : undefined,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    void runAction('Failed to delete tag', async () => {
      await api.deleteTag(tag.id);
      onChanged();
    });
  };

  const handleRestore = (item: TrashedDevice) =>
    runAction('Restore failed', async () => {
      const res = await api.restoreDevices([item.id]);
      if (res.conflicts.length > 0) {
        throw new Error(
          `${describeDevice(item)} can't be restored: another device already uses the same pairing code.`
        );
      }
      setMessage(`Restored ${describeDevice(item)}.`);
      setTrashItems(await api.listTrash());
      onChanged();
    });

  const handlePurge = async (item: TrashedDevice) => {
    const confirmed = await confirm({
      title: `Permanently delete ${describeDevice(item)}?`,
      message: 'Its pairing code and photos will be gone for good. This cannot be undone.',
      confirmLabel: 'Delete for good',
      destructive: true,
    });
    if (!confirmed) return;
    void runAction('Delete failed', async () => {
      await api.purgeTrashedDevice(item.id);
      setTrashItems(await api.listTrash());
      onChanged();
    });
  };

  const handleEmptyTrash = async () => {
    const count = trashItems?.length ?? 0;
    const confirmed = await confirm({
      title: `Permanently delete all ${plural(count, 'device')} in Trash?`,
      message: 'Their pairing codes and photos will be gone for good. This cannot be undone.',
      confirmLabel: 'Empty Trash',
      destructive: true,
    });
    if (!confirmed) return;
    void runAction('Could not empty Trash', async () => {
      const res = await api.emptyTrash();
      setMessage(`Permanently deleted ${plural(res.purged, 'device')}.`);
      setTrashItems(await api.listTrash());
      onChanged();
    });
  };

  const loadData = async () => {
    try {
      const [s, b] = await Promise.all([api.getSettings(), api.listBackups()]);
      setSettings(s);
      setBackups(b);
    } catch {
      // ignore
    }
    // A server from before phone keys has no list; the card stays hidden.
    api.listPhoneKeys().then(setPhones, () => setPhones(null));
    // For the count beside Trash. Trash itself loads again, with errors shown, when opened.
    api.listTrash().then(setTrashItems, () => undefined);
  };

  const revokePhone = async (phone: PhoneKey) => {
    const confirmed = await confirm({
      title: `Disconnect ${phone.name}?`,
      message: 'It stops syncing until it’s connected again. Its codes stay on the phone.',
      confirmLabel: 'Disconnect',
      destructive: true,
    });
    if (!confirmed) return;
    void runAction('Could not disconnect the phone', async () => {
      await api.revokePhoneKey(phone.id);
      setPhones((list) => (list ?? []).filter((p) => p.id !== phone.id));
      setMessage(`${phone.name} was disconnected.`);
    });
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleAddArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newArea.trim()) return;
    setError(null);
    setMessage(null);
    try {
      await api.createArea({ name: newArea.trim() });
      setNewArea('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create area');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategory.trim()) return;
    setError(null);
    setMessage(null);
    try {
      await api.createCategory({ name: newCategory.trim() });
      setNewCategory('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category');
    }
  };

  // Connect a phone: a one-time pairing code shown as a QR until a phone uses it.
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string; phonesBefore: number } | null>(null);
  const [pairingExpired, setPairingExpired] = useState(false);
  const pairingQr = pairing ? JSON.stringify({ serverUrl: window.location.origin, apiKey: pairing.code }) : null;
  // On a phone, the QR can't be scanned by the phone showing it: the app opens from a link instead.
  const pairingLink = pairing ? connectLink(window.location.origin, pairing.code) : null;
  const onPhone = isPhoneBrowser();

  // The code on show, for ending it when the QR goes away without a phone using it.
  const pairingCode = useRef<string | null>(null);
  pairingCode.current = pairing?.code ?? null;

  /** Closes the QR and ends its code on the server, so it stops working now, not in 10 minutes. */
  const cancelPairing = () => {
    const code = pairingCode.current;
    pairingCode.current = null;
    setPairing(null);
    if (code) api.endPairing(code).catch(() => undefined);
  };

  // Leaving Phones, leaving Settings, or closing the tab ends the code too.
  useEffect(() => {
    if (shown !== 'phones') cancelPairing();
  }, [shown]);
  useEffect(() => {
    const end = () => {
      if (pairingCode.current) api.endPairing(pairingCode.current).catch(() => undefined);
    };
    window.addEventListener('pagehide', end);
    return () => {
      window.removeEventListener('pagehide', end);
      end();
    };
  }, []);

  const startPairing = () =>
    void runAction('Could not make a QR', async () => {
      const { code, expiresAt } = await api.createPairing();
      setPairingExpired(false);
      setPairing({ code, expiresAt, phonesBefore: phones?.length ?? 0 });
    });

  // While the QR is up, watch for the phone that uses it, and for the QR running out.
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => {
      if (Date.now() > Date.parse(pairing.expiresAt)) {
        setPairingExpired(true);
        setPairing(null);
        return;
      }
      api.listPhoneKeys().then(
        (list) => {
          setPhones(list);
          if (list.length > pairing.phonesBefore) {
            setPairing(null);
            setMessage(`${list[0]?.name ?? 'The phone'} is connected.`);
          }
        },
        () => undefined
      );
    }, 2000);
    return () => clearInterval(timer);
  }, [pairing]);

  return (
    <main className="no-print flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5">
      <div className="flex items-center gap-3 mb-5">
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-night-700 bg-white dark:bg-night-850 inline-flex items-center gap-1.5 cursor-pointer">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Devices</span>
        </button>
        <h2 className="text-lg font-semibold">Settings</h2>
      </div>

      <div className="md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8 md:items-start">
        {/* A phone shows this list until a section is chosen; wider screens keep it beside the section. */}
        <nav aria-label="Settings sections" className={`${section ? 'hidden md:block' : 'block'} md:sticky md:top-20`}>
          <ul className="rounded-2xl border border-slate-200 dark:border-night-700 bg-white dark:bg-night-850 divide-y divide-slate-200 dark:divide-night-700 overflow-hidden md:rounded-none md:border-0 md:bg-transparent md:dark:bg-transparent md:divide-y-0 md:space-y-0.5">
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
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-night-800'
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
          <p className="mt-4 px-1 md:px-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            PairBasket is open source under the{' '}
            <a
              href="https://www.apache.org/licenses/LICENSE-2.0"
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-brand-600 dark:hover:text-brand-400">
              Apache License 2.0
            </a>
            .{' '}
            <a
              href={SOURCE_URL}
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-brand-600 dark:hover:text-brand-400">
              Source code
            </a>
            {' · '}
            <a
              href="/licenses.txt"
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-brand-600 dark:hover:text-brand-400">
              Open source licenses
            </a>
          </p>
        </nav>

        <section
          aria-labelledby="settings-section-title"
          className={`${section ? 'block' : 'hidden md:block'} min-w-0 space-y-4 text-xs`}>
          <button
            type="button"
            onClick={() => go(null)}
            className="md:hidden -ml-1 px-1 py-1 text-sm font-medium text-brand-600 dark:text-brand-400 inline-flex items-center gap-1 cursor-pointer">
            <ArrowLeft className="w-4 h-4" />
            <span>All settings</span>
          </button>
          <div className="space-y-1">
            <h3 id="settings-section-title" className="text-base font-semibold">
              {current.label}
            </h3>
            {current.intro && <p className="text-slate-500 dark:text-slate-400">{current.intro}</p>}
          </div>

          {message && (
            <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400">
              {message}
            </div>
          )}
          {error && (
            <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400">
              {error}
            </div>
          )}
          {shown === 'areas' && (
            <div className="space-y-2.5">
              <form onSubmit={handleAddArea} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newArea}
                  onChange={(e) => setNewArea(e.target.value)}
                  placeholder="Area name (e.g., Home Office)"
                  className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 field-focus"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-brand-600 text-white font-medium flex items-center gap-1 cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </form>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {areas.map((r) =>
                  editingArea?.id === r.id ? (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-night-800 border border-brand-500">
                      <input
                        type="text"
                        value={editingArea.name}
                        onChange={(e) => setEditingArea({ id: r.id, name: e.target.value })}
                        onKeyDown={async (e) => {
                          if (e.key === 'Escape') setEditingArea(null);
                          if (e.key === 'Enter' && editingArea.name.trim()) {
                            setError(null);
                            try {
                              await api.updateArea(r.id, { name: editingArea.name.trim() });
                              setEditingArea(null);
                              onChanged();
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Failed to rename area');
                            }
                          }
                        }}
                        autoFocus
                        className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!editingArea.name.trim()) return;
                            setError(null);
                            try {
                              await api.updateArea(r.id, { name: editingArea.name.trim() });
                              setEditingArea(null);
                              onChanged();
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Failed to rename area');
                            }
                          }}
                          className="p-2 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                          title="Save">
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingArea(null)}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-slate-700/40 cursor-pointer"
                          title="Cancel">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-night-800 border border-slate-200 dark:border-night-700">
                      <span className="truncate font-medium">{r.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingArea({ id: r.id, name: r.name })}
                          className="p-2 rounded-lg text-slate-400 hover:text-brand-500 hover:bg-brand-500/10 cursor-pointer"
                          title="Rename area">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteArea(r)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                          title="Delete area">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          )}

          {shown === 'categories' && (
            <div className="space-y-2.5">
              <form onSubmit={handleAddCategory} className="flex gap-2">
                <input
                  type="text"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="New category name"
                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 field-focus"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-brand-600 text-white font-medium flex items-center gap-1 cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </form>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {categories.map((c) =>
                  editingCategory?.id === c.id ? (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-night-800 border border-brand-500">
                      <input
                        type="text"
                        value={editingCategory.name}
                        onChange={(e) => setEditingCategory({ id: c.id, name: e.target.value })}
                        onKeyDown={async (e) => {
                          if (e.key === 'Escape') setEditingCategory(null);
                          if (e.key === 'Enter' && editingCategory.name.trim()) {
                            setError(null);
                            try {
                              await api.updateCategory(c.id, {
                                name: editingCategory.name.trim(),
                              });
                              setEditingCategory(null);
                              onChanged();
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Failed to rename category');
                            }
                          }
                        }}
                        autoFocus
                        className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!editingCategory.name.trim()) return;
                            setError(null);
                            try {
                              await api.updateCategory(c.id, {
                                name: editingCategory.name.trim(),
                              });
                              setEditingCategory(null);
                              onChanged();
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Failed to rename category');
                            }
                          }}
                          className="p-2 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                          title="Save">
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCategory(null)}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-slate-700/40 cursor-pointer"
                          title="Cancel">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-night-800 border border-slate-200 dark:border-night-700">
                      <span className="truncate font-medium">{c.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingCategory({ id: c.id, name: c.name })}
                          className="p-2 rounded-lg text-slate-400 hover:text-brand-500 hover:bg-brand-500/10 cursor-pointer"
                          title="Rename category">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCategory(c)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                          title="Delete category">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          )}

          {shown === 'tags' && (
            <div className="space-y-2.5">
              {tags.length === 0 ? (
                <div className="py-6 text-center rounded-xl border border-dashed border-slate-200 dark:border-night-700 text-slate-500 dark:text-slate-400">
                  No tags yet. Add them while adding or editing a device.
                </div>
              ) : (
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {tags.map((t) => {
                    const count = tagCount(t);
                    const editing = editingTag?.id === t.id;
                    return (
                      <li
                        key={t.id}
                        className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-night-800 border ${
                          editing ? 'border-brand-500' : 'border-slate-200 dark:border-night-700'
                        }`}>
                        {editing ? (
                          <input
                            type="text"
                            value={editingTag.name}
                            onChange={(e) => setEditingTag({ id: t.id, name: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setEditingTag(null);
                              if (e.key === 'Enter') {
                                // Ends the key press here: renaming onto another tag opens a
                                // confirmation, whose Cancel takes focus and would get the Enter.
                                e.preventDefault();
                                void handleRenameTag(t, editingTag.name);
                              }
                            }}
                            aria-label={`New name for ${t.name}`}
                            autoFocus
                            className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
                          />
                        ) : (
                          <span className="min-w-0 flex items-baseline gap-2">
                            <span className="truncate font-medium">{t.name}</span>
                            <span
                              className={`shrink-0 ${count ? 'text-slate-500 dark:text-slate-400' : 'text-amber-600 dark:text-amber-400'}`}>
                              {count ? plural(count, 'device') : 'Unused'}
                            </span>
                          </span>
                        )}
                        <div className="flex items-center gap-1 shrink-0">
                          {editing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleRenameTag(t, editingTag.name)}
                                className="p-2 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                                title="Save">
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingTag(null)}
                                className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-slate-700/40 cursor-pointer"
                                title="Cancel">
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditingTag({ id: t.id, name: t.name })}
                                className="p-2 rounded-lg text-slate-400 hover:text-brand-500 hover:bg-brand-500/10 cursor-pointer"
                                title="Rename tag"
                                aria-label={`Rename tag ${t.name}`}>
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTag(t)}
                                className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                                title="Delete tag"
                                aria-label={`Delete tag ${t.name}`}>
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {shown === 'backups' && (
            <BackupsSection
              settings={settings}
              backups={backups}
              onBackupsChanged={loadData}
              runAction={runAction}
              setMessage={setMessage}
              onChanged={onChanged}
            />
          )}

          {shown === 'trash' && (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-slate-500 dark:text-slate-400 max-w-md">
                  Deleted devices stay here for {plural(trashRetentionDays, 'day')}, with their photos, then are removed
                  for good.
                </p>
                {trashItems && trashItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleEmptyTrash()}
                    className="px-3 py-1.5 rounded-lg bg-red-600/10 hover:bg-red-600/20 text-red-600 dark:text-red-400 font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    <Trash2 className="w-3.5 h-3.5" /> Empty Trash
                  </button>
                )}
              </div>

              {trashItems === null ? (
                <div className="py-6 text-center text-slate-500 dark:text-slate-400">Loading…</div>
              ) : trashItems.length === 0 ? (
                <div className="py-6 text-center rounded-xl border border-dashed border-slate-200 dark:border-night-700 text-slate-500 dark:text-slate-400">
                  Trash is empty.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-night-700 border border-slate-200 dark:border-night-700 rounded-xl">
                  {trashItems.map((item) => (
                    <div key={item.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-medium truncate">{describeDevice(item)}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.codes[0] && <span className="font-mono">{item.codes[0].manualCode} · </span>}
                          Deleted {formatDate(item.deletedAt)} · removed for good {formatDate(item.purgeAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRestore(item)}
                          className="px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer">
                          <RotateCcw className="w-3.5 h-3.5" /> Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePurge(item)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                          title="Delete permanently"
                          aria-label={`Delete ${describeDevice(item)} permanently`}>
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {shown === 'phones' && (
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-night-700 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="font-semibold text-sm flex items-center gap-1.5">
                      <Smartphone className="w-4 h-4 text-brand-500" />
                      Your phones
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      To add one, click <strong>Connect a phone</strong> and scan the QR in the app, under Settings ›
                      Connect a server.
                    </div>
                  </div>
                  {!pairing && (
                    <button
                      type="button"
                      onClick={startPairing}
                      className="px-3 py-1.5 rounded-lg bg-brand-600 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Connect a phone</span>
                    </button>
                  )}
                </div>

                {pairingExpired && !pairing && (
                  <div className="text-amber-700 dark:text-amber-400">
                    That QR expired. Click <strong>Connect a phone</strong> for a new one.
                  </div>
                )}

                {pairing && pairingQr && (
                  <div className="space-y-2.5">
                    {onPhone && pairingLink && (
                      <div className="space-y-1.5">
                        <a
                          href={pairingLink}
                          className="w-full px-3 py-2.5 rounded-lg bg-brand-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5">
                          <Smartphone className="w-4 h-4" />
                          <span>Open in the PairBasket app</span>
                        </a>
                        <div className="text-slate-500 dark:text-slate-400 text-center">
                          On this phone, with the app installed. Or scan the QR from another phone.
                        </div>
                      </div>
                    )}
                    <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col items-center gap-2 text-slate-900">
                      <QrDisplay value={pairingQr} size={180} />
                      <div className="text-[11px] text-slate-600">Waiting for the phone…</div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-slate-500 dark:text-slate-400">
                        No camera? In the app, choose <strong>Enter address and key</strong>, and enter these:
                      </div>
                      <CopyField label="Address" value={window.location.origin} />
                      <CopyField label="Code" value={pairing.code} />
                    </div>
                    <button
                      type="button"
                      onClick={cancelPairing}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 font-medium cursor-pointer">
                      Cancel
                    </button>
                  </div>
                )}

                <div className="border-t border-slate-200 dark:border-night-700 pt-2.5">
                  {!phones || phones.length === 0 ? (
                    <div className="text-slate-500 dark:text-slate-400">No phones connected yet.</div>
                  ) : (
                    <ul className="divide-y divide-slate-200 dark:divide-night-700">
                      {phones.map((phone) => (
                        <li key={phone.id} className="flex items-center justify-between gap-3 py-2 first:pt-0">
                          <div className="min-w-0">
                            <div className="font-medium text-sm truncate">{phone.name}</div>
                            <div className="text-slate-500 dark:text-slate-400">
                              Connected {new Date(phone.createdAt).toLocaleDateString()}
                              {phone.lastUsedAt ? ` · last synced ${new Date(phone.lastUsedAt).toLocaleString()}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void revokePhone(phone)}
                            className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 font-medium cursor-pointer shrink-0">
                            Disconnect
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {shown === 'api' && (
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-night-700 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="font-semibold text-sm flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-brand-500" />
                      Your key
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      Scripts send it as <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>. With{' '}
                      <code className="font-mono">AUTH_MODE=apikey</code>, browsers ask for it too.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (
                        settings?.hasApiKey &&
                        !(await confirm({
                          title: 'Rotate the API key?',
                          message:
                            'Scripts using it stop working until given the new one, and every browser is signed out. Connected phones keep working.',
                          confirmLabel: 'Rotate key',
                          destructive: true,
                        }))
                      ) {
                        return;
                      }
                      void runAction('Could not generate a key', async () => {
                        const next = await api.updateSettings({ rotateApiKey: true });
                        setSettings(next);
                        setRevealedKey(next.apiKey ?? null);
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{settings?.hasApiKey ? 'Rotate key' : 'Generate key'}</span>
                  </button>
                </div>

                {settings?.hasApiKey && settings.authMode === 'none' && (
                  <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400">
                    <strong>This key is not being enforced.</strong> With{' '}
                    <code className="font-mono">AUTH_MODE=none</code> the API stays open to anyone who can reach this
                    port, with or without the key. Set <code className="font-mono">AUTH_MODE=apikey</code> on the
                    container to require it, or <code className="font-mono">AUTH_MODE=proxy</code> if a reverse proxy
                    already authenticates for you.
                  </div>
                )}

                {revealedKey ? (
                  <div className="space-y-1">
                    <div className="text-slate-500 dark:text-slate-400">Copy it now: it isn’t shown again.</div>
                    <CopyField label="API key" value={revealedKey} />
                  </div>
                ) : settings?.hasApiKey ? (
                  <div className="text-slate-500 dark:text-slate-400">
                    A key is set. It’s shown once, when it’s made; <strong>Rotate key</strong> makes a new one.
                  </div>
                ) : null}

                {settings?.authMode === 'apikey' && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.lock();
                        window.location.reload();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Could not sign out');
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 font-medium cursor-pointer">
                    Lock this browser
                  </button>
                )}
              </div>
              <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-night-800 border border-slate-200 dark:border-night-700 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 basis-56">
                  <div className="font-semibold text-sm flex items-center gap-1.5">
                    <BookOpen className="w-4 h-4 text-brand-500" />
                    OpenAPI 3.1 Documentation
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    The interactive reference, and the machine-readable spec to generate a client from.
                  </div>
                </div>
                <div className="flex gap-2">
                  <a
                    href="/api/docs"
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-brand-600 text-white font-semibold">
                    Open /api/docs
                  </a>
                  <a
                    href="/api/v1/openapi.json"
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-night-700 bg-white dark:bg-night-850 font-mono">
                    openapi.json
                  </a>
                </div>
              </div>
            </div>
          )}
          {shown === 'general' && (
            // One list of settings, each a label on the left and its control on the right.
            <div className="rounded-2xl border border-slate-200 dark:border-night-700 bg-white dark:bg-night-850 divide-y divide-slate-200 dark:divide-night-700">
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium">Theme</div>
                  <div className="text-slate-500 dark:text-slate-400">
                    System follows your device’s light or dark setting.
                  </div>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Theme"
                  className="inline-grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-night-800 border border-slate-200 dark:border-night-700 text-xs font-medium">
                  {THEMES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      role="radio"
                      aria-checked={theme === t.value}
                      onClick={() => onThemeChange(t.value)}
                      className={`px-3.5 py-1.5 rounded-lg cursor-pointer ${
                        theme === t.value
                          ? 'bg-white dark:bg-night-850 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}>
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {settings && (
                <div className="flex items-center justify-between gap-6 p-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">Look up maker and model</div>
                    <div className="text-slate-500 dark:text-slate-400">
                      For new Matter devices, from the CSA’s public product list. Only the product IDs are sent.
                    </div>
                  </div>
                  <Switch
                    label="Look up maker and model"
                    checked={settings.dclLookupEnabled}
                    onChange={(checked) =>
                      void runAction('That setting couldn’t be saved', async () => {
                        setSettings(await api.updateSettings({ dclLookupEnabled: checked }));
                      })
                    }
                  />
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
