import type { Category, Device, ExportBundle, Area, Tag } from '@mattervault/shared';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  Download,
  HardDrive,
  KeyRound,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Shapes,
  Smartphone,
  SunMoon,
  Tag as TagIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  api,
  type BackupLogItem,
  type ImportSummary,
  type SettingsState,
  type TrashedDevice,
} from '../lib/api.js';
import type { ThemePreference } from '../hooks/useTheme.js';
import type { SettingsSection } from '../lib/settingsRoute.js';
import { ActionMenu } from './ActionMenu.js';
import { Select } from './Select.js';
import { QrDisplay } from './QrDisplay.js';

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
  /** The section on show; null lists the sections on a phone and shows Areas on wider screens. */
  section: SettingsSection | null;
  /** Moves to a section, or back to the list (null). */
  onNavigate: (section: SettingsSection | null) => void;
  /** Back to the vault. */
  onClose: () => void;
  onChanged: () => void;
}

const SECTIONS: { key: SettingsSection; label: string; icon: ReactNode; intro?: string }[] = [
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
    intro: 'Tags are added while editing a device. Deleting one removes it from every device.',
  },
  {
    key: 'backups',
    label: 'Backups',
    icon: <HardDrive className="w-4 h-4" />,
    intro: 'Export and import your vault, and the snapshots the server takes.',
  },
  { key: 'trash', label: 'Trash', icon: <Trash2 className="w-4 h-4" /> },
  {
    key: 'mobile',
    label: 'Mobile app & API',
    icon: <Smartphone className="w-4 h-4" />,
    intro: 'Connect the iPhone or Android app, and the API it uses.',
  },
  {
    key: 'appearance',
    label: 'Appearance',
    icon: <SunMoon className="w-4 h-4" />,
    intro: 'How MatterVault looks in this browser. System follows your device’s light or dark setting.',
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
  // Wider screens always show a section; a phone shows the list until one is chosen.
  const shown: SettingsSection = section ?? 'areas';
  const [newArea, setNewArea] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [editingArea, setEditingArea] = useState<{ id: string; name: string } | null>(null);
  const [editingCategory, setEditingCategory] = useState<{ id: string; name: string } | null>(null);

  const [settings, setSettings] = useState<SettingsState | null>(null);
  const [backups, setBackups] = useState<BackupLogItem[]>([]);
  const [importBundle, setImportBundle] = useState<ExportBundle | null>(null);
  const [importStrategy, setImportStrategy] = useState<'skip' | 'overwrite'>('skip');
  const [importPreview, setImportPreview] = useState<ImportSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [trashItems, setTrashItems] = useState<TrashedDevice[] | null>(null);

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
  };
  const current = SECTIONS.find((s) => s.key === shown)!;

  const handleDeleteArea = (area: Area) => {
    const affected = devices.filter((d) => d.areaId === area.id).length;
    const detail =
      affected > 0
        ? `\n\n${plural(affected, 'device')} in it will become unassigned. The devices themselves are kept.`
        : '\n\nNo devices are in this area.';
    if (!window.confirm(`Delete the area "${area.name}"?${detail}`)) return;
    void runAction('Failed to delete area', async () => {
      await api.deleteArea(area.id);
      onChanged();
    });
  };

  const handleDeleteCategory = (category: Category) => {
    const affected = devices.filter((d) => d.categoryId === category.id).length;
    const detail =
      affected > 0
        ? `\n\n${plural(affected, 'device')} will lose this category. The devices themselves are kept.`
        : '\n\nNo devices use this category.';
    if (!window.confirm(`Delete the category "${category.name}"?${detail}`)) return;
    void runAction('Failed to delete category', async () => {
      await api.deleteCategory(category.id);
      onChanged();
    });
  };

  const handleDeleteTag = (tag: Tag) => {
    const affected = devices.filter((d) => d.tags.some((t) => t.id === tag.id)).length;
    const detail =
      affected > 0 ? `\n\nIt will be removed from ${plural(affected, 'device')}.` : '';
    if (!window.confirm(`Delete the tag "${tag.name}"?${detail}`)) return;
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
          `${describeDevice(item)} can't be restored: another device in your vault already uses the same pairing code.`
        );
      }
      setMessage(`Restored ${describeDevice(item)}.`);
      setTrashItems(await api.listTrash());
      onChanged();
    });

  const handlePurge = (item: TrashedDevice) => {
    if (
      !window.confirm(
        `Permanently delete ${describeDevice(item)}?\n\nIts pairing code and photos will be gone for good. This cannot be undone.`
      )
    ) {
      return;
    }
    void runAction('Delete failed', async () => {
      await api.purgeTrashedDevice(item.id);
      setTrashItems(await api.listTrash());
      onChanged();
    });
  };

  const handleEmptyTrash = () => {
    const count = trashItems?.length ?? 0;
    if (
      !window.confirm(
        `Permanently delete all ${plural(count, 'device')} in Trash?\n\nTheir pairing codes and photos will be gone for good. This cannot be undone.`
      )
    ) {
      return;
    }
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

  const handleSelectImportFile = async (file: File) => {
    setError(null);
    setMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ExportBundle;
      setImportBundle(parsed);
      const preview = await api.importBundle(parsed, { dryRun: true, strategy: importStrategy });
      setImportPreview(preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid MatterVault JSON export file');
      setImportBundle(null);
      setImportPreview(null);
    }
  };

  const handleRunImport = async () => {
    if (!importBundle) return;
    setError(null);
    try {
      const res = await api.importBundle(importBundle, {
        dryRun: false,
        strategy: importStrategy,
      });
      setMessage(
        `Imported: ${res.added} added, ${res.updated} updated, ` +
          (res.restored > 0 ? `${res.restored} restored from Trash, ` : '') +
          `${res.skipped} skipped.`
      );
      setImportBundle(null);
      setImportPreview(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    }
  };

  const mobileQrPayload = revealedKey
    ? JSON.stringify({ serverUrl: window.location.origin, apiKey: revealedKey })
    : null;

  return (
    <main className="no-print flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5">
      <div className="flex items-center gap-3 mb-5">
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#263148] bg-white dark:bg-[#121826] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Vault</span>
        </button>
        <h2 className="text-lg font-semibold">Settings</h2>
      </div>

      <div className="md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8 md:items-start">
        {/* A phone shows this list until a section is chosen; wider screens keep it beside the section. */}
        <nav aria-label="Settings sections" className={`${section ? 'hidden md:block' : 'block'} md:sticky md:top-20`}>
          <ul className="rounded-2xl border border-slate-200 dark:border-[#263148] bg-white dark:bg-[#121826] divide-y divide-slate-200 dark:divide-[#263148] overflow-hidden md:rounded-none md:border-0 md:bg-transparent md:dark:bg-transparent md:divide-y-0 md:space-y-0.5">
            {SECTIONS.map((s) => {
              const active = shown === s.key;
              return (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => go(s.key)}
                    aria-current={section === s.key ? 'page' : undefined}
                    className={`w-full flex items-center gap-3 px-4 py-3 md:px-3 md:py-2 md:rounded-lg text-sm text-left cursor-pointer ${
                      active
                        ? // On a phone's list nothing is chosen yet, so only wider screens mark it.
                          `${section ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400' : ''} md:bg-blue-500/10 md:text-blue-600 md:dark:text-blue-400 font-medium`
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a2234]'
                    }`}
                  >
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
        </nav>

        <section
          aria-labelledby="settings-section-title"
          className={`${section ? 'block' : 'hidden md:block'} min-w-0 space-y-4 text-xs`}
        >
          <button
            type="button"
            onClick={() => go(null)}
            className="md:hidden -ml-1 px-1 py-1 text-sm font-medium text-blue-600 dark:text-blue-400 inline-flex items-center gap-1 cursor-pointer"
          >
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
                  className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234]"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </form>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {areas.map((r) =>
                  editingArea?.id === r.id ? (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-blue-500"
                    >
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
                          title="Save"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingArea(null)}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-slate-700/40 cursor-pointer"
                          title="Cancel"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]"
                    >
                      <span className="truncate font-medium">{r.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingArea({ id: r.id, name: r.name })}
                          className="p-2 rounded-lg text-slate-400 hover:text-blue-500 hover:bg-blue-500/10 cursor-pointer"
                          title="Rename area"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteArea(r)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                          title="Delete area"
                        >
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
                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234]"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </form>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {categories.map((c) =>
                  editingCategory?.id === c.id ? (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-blue-500"
                    >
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
                              setError(
                                err instanceof Error ? err.message : 'Failed to rename category'
                              );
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
                              setError(
                                err instanceof Error ? err.message : 'Failed to rename category'
                              );
                            }
                          }}
                          className="p-2 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                          title="Save"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCategory(null)}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-slate-700/40 cursor-pointer"
                          title="Cancel"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]"
                    >
                      <span className="truncate font-medium">{c.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingCategory({ id: c.id, name: c.name })}
                          className="p-2 rounded-lg text-slate-400 hover:text-blue-500 hover:bg-blue-500/10 cursor-pointer"
                          title="Rename category"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(c)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                          title="Delete category"
                        >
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
                  <div className="py-6 text-center rounded-xl border border-dashed border-slate-200 dark:border-[#263148] text-slate-500 dark:text-slate-400">
                    No tags yet. Add tags when creating or editing any device.
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {tags.map((t) => (
                      <span
                        key={t.id}
                        className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]"
                      >
                        <span>{t.name}</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteTag(t)}
                          className="p-1.5 rounded-full text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                          title="Delete tag"
                          aria-label={`Delete tag ${t.name}`}
                        >
                          {/* A chip's remove mark, as on the filter chips; it still asks first. */}
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

        {shown === 'backups' && (
          <div className="space-y-4 text-xs">
            {settings && (
              <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148] space-y-2">
                <label className="flex items-center justify-between cursor-pointer">
                  <span>
                    <strong>Auto JSON mirror (/data/vault.json)</strong>
                    <span className="block text-slate-500 dark:text-slate-400">
                      Keeps a human-readable JSON copy synced alongside SQLite on every edit.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.autoJsonMirror}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      void runAction('Could not save setting', async () => {
                        setSettings(await api.updateSettings({ autoJsonMirror: checked }));
                      });
                    }}
                    className="accent-blue-600"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer pt-2 border-t border-slate-200 dark:border-[#263148]">
                  <span>
                    <strong>CSA DCL vendor/product lookup</strong>
                    <span className="block text-slate-500 dark:text-slate-400">
                      Queries public VID/PID metadata only (never transmits PINs).
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.dclLookupEnabled}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      void runAction('Could not save setting', async () => {
                        setSettings(await api.updateSettings({ dclLookupEnabled: checked }));
                      });
                    }}
                    className="accent-blue-600"
                  />
                </label>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <ActionMenu
                label="Export"
                icon={<Download className="w-3.5 h-3.5" />}
                buttonClassName="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                items={[
                  {
                    key: 'json',
                    label: 'JSON',
                    description: 'Backup. Imports back into MatterVault.',
                    href: '/api/v1/export?format=json',
                  },
                  {
                    key: 'zip',
                    label: 'ZIP with photos',
                    description: 'Backup including sticker and device photos. Imports back.',
                    href: '/api/v1/export?format=zip',
                  },
                  {
                    key: 'csv',
                    label: 'CSV (codes)',
                    description: 'One row per code, for a spreadsheet or password manager. Export only.',
                    href: '/api/v1/export?format=csv',
                    separated: true,
                  },
                ]}
              />
              <button
                type="button"
                onClick={() =>
                  void runAction('Snapshot failed', async () => {
                    const res = await api.runBackupNow();
                    if (res.status !== 'success') {
                      throw new Error(`Snapshot failed: ${res.errorMessage ?? 'unknown error'}`);
                    }
                    setMessage(`Snapshot created: ${res.filePath}`);
                    await loadData();
                  })
                }
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-100 dark:bg-[#1a2234] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <HardDrive className="w-3.5 h-3.5" /> Snapshot now
              </button>
            </div>

            {/* Import JSON */}
            <div className="p-3 rounded-xl border border-slate-200 dark:border-[#263148] space-y-2">
              <div className="font-semibold">Import MatterVault JSON</div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Choose .json file</span>
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleSelectImportFile(f);
                    }}
                  />
                </label>
                <Select
                  size="sm"
                  wrapperClassName="w-auto"
                  value={importStrategy}
                  onChange={(e) => setImportStrategy(e.target.value as 'skip' | 'overwrite')}
                  aria-label="When a device already exists"
                >
                  <option value="skip">Skip duplicates</option>
                  <option value="overwrite">Overwrite matching</option>
                </Select>
              </div>
              {importPreview && (
                <div className="p-2.5 rounded-lg bg-blue-500/10 border border-blue-500/30 flex items-center justify-between gap-2">
                  <span>
                    Preview: {importPreview.added} to add, {importPreview.updated} to update,{' '}
                    {importPreview.restored > 0 ? `${importPreview.restored} to restore from Trash, ` : ''}
                    {importPreview.skipped} skipped.
                  </span>
                  <button
                    type="button"
                    onClick={handleRunImport}
                    className="px-3 py-1 rounded-md bg-blue-600 text-white font-semibold cursor-pointer"
                  >
                    Confirm import
                  </button>
                </div>
              )}
            </div>

            {/* Recent snapshots */}
            <div className="space-y-1.5">
              <div className="font-semibold">Recent SQLite + JSON Snapshots</div>
              {backups.length === 0 ? (
                <div className="text-slate-500 dark:text-slate-400">No snapshots recorded yet.</div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-[#263148] border border-slate-200 dark:border-[#263148] rounded-xl">
                  {backups.map((b) => (
                    <div key={b.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono truncate">{b.filePath ?? b.errorMessage}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {b.kind} · {b.status}
                          {b.sizeBytes ? ` · ${Math.max(1, Math.round(b.sizeBytes / 1024))} KB` : ''}
                        </div>
                      </div>
                      {b.status === 'success' && b.filePath ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={`/api/v1/backups/${b.id}/download?format=json`}
                            className="px-2 py-1 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-1 font-medium shrink-0"
                            title="Download JSON snapshot"
                          >
                            <Download className="w-3 h-3" />
                            <span>JSON</span>
                          </a>
                          <a
                            href={`/api/v1/backups/${b.id}/download?format=db`}
                            className="px-2 py-1 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-1 font-medium shrink-0"
                            title="Download SQLite snapshot"
                          >
                            <Download className="w-3 h-3" />
                            <span>DB</span>
                          </a>
                        </div>
                      ) : (
                        <span className="text-red-500 text-[11px] shrink-0">{b.status}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {shown === 'trash' && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-slate-500 dark:text-slate-400 max-w-md">
                Deleted devices stay here for {plural(trashRetentionDays, 'day')}, with their photos,
                then are removed for good.
              </p>
              {trashItems && trashItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleEmptyTrash}
                  className="px-3 py-1.5 rounded-lg bg-red-600/10 hover:bg-red-600/20 text-red-600 dark:text-red-400 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Empty Trash
                </button>
              )}
            </div>

            {trashItems === null ? (
              <div className="py-6 text-center text-slate-500 dark:text-slate-400">Loading…</div>
            ) : trashItems.length === 0 ? (
              <div className="py-6 text-center rounded-xl border border-dashed border-slate-200 dark:border-[#263148] text-slate-500 dark:text-slate-400">
                Trash is empty.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#263148] border border-slate-200 dark:border-[#263148] rounded-xl">
                {trashItems.map((item) => (
                  <div key={item.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{describeDevice(item)}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.codes[0] && <span className="font-mono">{item.codes[0].manualCode} · </span>}
                        Deleted {formatDate(item.deletedAt)} · removed for good{' '}
                        {formatDate(item.purgeAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleRestore(item)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePurge(item)}
                        className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                        title="Delete permanently"
                        aria-label={`Delete ${describeDevice(item)} permanently`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {shown === 'mobile' && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-[#263148] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-blue-500" />
                    Connect a mobile app (bearer API key)
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    Generates a Bearer token for <code className="font-mono">/api/v1/*</code> so
                    native apps bypass reverse-proxy cookie redirects.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void runAction('Could not generate a key', async () => {
                      const next = await api.updateSettings({ rotateApiKey: true });
                      setSettings(next);
                      setRevealedKey(next.apiKey ?? null);
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{settings?.hasApiKey ? 'Rotate key' : 'Generate key'}</span>
                </button>
              </div>

              {settings?.hasApiKey && settings.authMode === 'none' && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400">
                  <strong>This key is not being enforced.</strong> With{' '}
                  <code className="font-mono">AUTH_MODE=none</code> the API stays open to anyone
                  who can reach this port, with or without the key. Set{' '}
                  <code className="font-mono">AUTH_MODE=apikey</code> on the container to require
                  it, or <code className="font-mono">AUTH_MODE=proxy</code> if a reverse proxy
                  already authenticates for you.
                </div>
              )}

              {settings?.hasApiKey && !mobileQrPayload && (
                <div className="text-slate-500 dark:text-slate-400">
                  A key is set. Click <strong>Rotate key</strong> to replace it and reveal a new QR
                  pairing code — rotating also signs out every browser session.
                </div>
              )}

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
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] font-medium cursor-pointer"
                >
                  Lock this browser
                </button>
              )}

              {mobileQrPayload && (
                <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col items-center gap-2 text-slate-900">
                  <QrDisplay value={mobileQrPayload} size={160} />
                  <div className="font-mono text-[11px] break-all text-center text-slate-600">
                    {revealedKey}
                  </div>
                </div>
              )}
            </div>
            <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148] flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-sm flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4 text-blue-500" />
                  OpenAPI 3.1 Documentation
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Interactive Scalar reference &amp; machine-readable spec for native mobile SDK
                  generation.
                </div>
              </div>
              <div className="flex gap-2">
                <a
                  href="/api/docs"
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold"
                >
                  Open /api/docs
                </a>
                <a
                  href="/api/v1/openapi.json"
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#263148] bg-white dark:bg-[#121826] font-mono"
                >
                  openapi.json
                </a>
              </div>
            </div>

          </div>
        )}
        {shown === 'appearance' && (
          <div
            role="radiogroup"
            aria-label="Theme"
            className="inline-grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148] text-sm font-medium"
          >
            {THEMES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={theme === t.value}
                onClick={() => onThemeChange(t.value)}
                className={`px-5 py-1.5 rounded-lg cursor-pointer ${
                  theme === t.value
                    ? 'bg-white dark:bg-[#121826] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        </section>
      </div>
    </main>
  );
}
