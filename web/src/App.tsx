import {
  PROTOCOL_LABELS,
  activeFilterCount,
  filterDevices,
  isIncomplete,
  sortDevices,
  type Category,
  type Criteria,
  type NameLookup,
  type SortBy,
  type Device,
  type MetaResponse,
  type Protocol,
  type Area,
  type Tag,
} from '@pairbasket/shared';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  GalleryHorizontalEnd,
  Merge,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddScanModal } from './components/AddScanModal.js';
import { BulkEditModal } from './components/BulkEditModal.js';
import { DeviceCard, type CardModifiers } from './components/DeviceCard.js';
import { EditDeviceModal } from './components/EditDeviceModal.js';
import { MergeModal } from './components/MergeModal.js';
import { MultiSelectDropdown } from './components/MultiSelectDropdown.js';
import { FilterSheet } from './components/FilterSheet.js';
import { FlipThrough } from './components/FlipThrough.js';
import { BrandMark } from './components/BrandMark.js';
import { PrintSheet } from './components/PrintSheet.js';
import { RepairModal } from './components/RepairModal.js';
import { SettingsPage } from './components/SettingsPage.js';
import { useTheme } from './hooks/useTheme.js';
import { UnlockScreen } from './components/UnlockScreen.js';
import { ApiClientError, api, setUnauthorizedHandler } from './lib/api.js';
import { useSettingsRoute } from './lib/settingsRoute.js';
import { ConfirmProvider, useConfirm } from './components/Confirm.js';
import {
  canSwitchToHttps,
  consumeScanParam,
  httpsScanUrl,
  isTouchDevice,
  navigateTo,
  probeHttpsTrusted,
  type ScanTarget,
} from './lib/secureScan.js';

function describeDevice(d: Device): string {
  return d.name?.trim() || d.model || d.manufacturer || d.codes[0]?.manualCode || 'Unnamed device';
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

type Notice = {
  kind: 'info' | 'error';
  message: string;
  /** Offered after a delete: puts the devices back from Trash. */
  undoIds?: string[];
};

/** The app, with the confirmation dialogs its screens ask for. */
export function App() {
  return (
    <ConfirmProvider>
      <AppContent />
    </ConfirmProvider>
  );
}

function AppContent() {
  const confirm = useConfirm();
  const { preference, setPreference } = useTheme();
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [showRetired, setShowRetired] = useState(false);
  const [sortBy, setSortBy] = useState<SortBy>('updated');
  const [selectedAreaIds, setSelectedAreaIds] = useState<string[]>([]);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [selectedTagNames, setSelectedTagNames] = useState<string[]>([]);
  const [selectedProtocols, setSelectedProtocols] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [collapsedAreas, setCollapsedAreas] = useState<Set<string>>(() => new Set());
  const [printMode, setPrintMode] = useState(false);
  const [flippingThrough, setFlippingThrough] = useState(false);
  const [showFilterSheet, setShowFilterSheet] = useState(false);

  const [showAddModal, setShowAddModal] = useState(false);
  // Settings is a page with its own address (#settings, #settings/trash), not a dialog.
  const [settingsView, navigateSettings] = useSettingsRoute();
  const [activeDevice, setActiveDevice] = useState<Device | null>(null);
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [showBulkEditModal, setShowBulkEditModal] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  // Notices dismiss themselves; an undo offer stays a little longer than plain info,
  // and errors stay until dismissed so they cannot be missed.
  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const timer = setTimeout(() => setNotice(null), notice.undoIds ? 10_000 : 5_000);
    return () => clearTimeout(timer);
  }, [notice]);

  const refreshAll = useCallback(async () => {
    try {
      const [m, d, r, c, t] = await Promise.all([
        api.getMeta(),
        api.listDevices(),
        api.listAreas(),
        api.listCategories(),
        api.listTags(),
      ]);
      setMeta(m);
      setDevices(d);
      setAreas(r);
      setCategories(c);
      setTags(t);
      setLocked(false);
      setLoadError(null);
    } catch (err) {
      // A locked vault is not a failure — it is the normal first contact under
      // AUTH_MODE=apikey, and must never be mistaken for an empty or broken vault.
      if (err instanceof ApiClientError && err.status === 401) {
        setLocked(true);
        setLoadError(null);
      } else {
        setLoadError(err instanceof Error ? err.message : 'Could not reach PairBasket.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Signed out mid-session (the key was rotated, the session expired): back to the unlock
  // screen, rather than an error on whatever was being done.
  useEffect(() => {
    setUnauthorizedHandler(() => setLocked(true));
    return () => setUnauthorizedHandler(null);
  }, []);

  // Live camera on a phone needs HTTPS. When this page is plain HTTP and the phone already
  // trusts the built-in HTTPS port, Add goes straight to the HTTPS scanner; otherwise the
  // scanner offers the switch itself. The check is a quiet background request.
  const httpsPort = meta?.httpsEnabled ? meta.publicHttpsPort : null;
  const [httpsTrusted, setHttpsTrusted] = useState(false);
  const shouldProbeHttps = canSwitchToHttps(httpsPort) && isTouchDevice();
  useEffect(() => {
    if (!shouldProbeHttps || !httpsPort) return;
    let live = true;
    void probeHttpsTrusted(httpsPort).then((ok) => {
      if (live) setHttpsTrusted(ok);
    });
    return () => {
      live = false;
    };
  }, [shouldProbeHttps, httpsPort]);

  // Arrived from that switch (?scan=camera): open the scanner straight away. A switch made
  // while adding a code to a saved device reopens its Edit dialog with "Add another code"
  // showing, once the devices have loaded.
  const [scanTarget, setScanTarget] = useState<ScanTarget | null>(null);
  const [addCodeOnOpen, setAddCodeOnOpen] = useState(false);
  useEffect(() => {
    const request = consumeScanParam();
    if (!request) return;
    if (request.target) setScanTarget(request.target);
    else setShowAddModal(true);
  }, []);
  useEffect(() => {
    if (!scanTarget || !meta) return;
    if (devices.length === 0 && meta.deviceCount > 0) return; // still loading
    setScanTarget(null);
    const device = devices.find((d) => d.id === scanTarget.deviceId);
    if (!device) {
      setNotice({ kind: 'error', message: 'That device no longer exists.' });
      return;
    }
    setAddCodeOnOpen(true);
    setEditingDevice(device);
  }, [scanTarget, devices, meta]);
  // The dialog reads the flag when it opens; clear it so the next one opens normally.
  useEffect(() => {
    if (addCodeOnOpen && editingDevice) setAddCodeOnOpen(false);
  }, [addCodeOnOpen, editingDevice]);

  const openAddModal = () => {
    if (httpsTrusted && canSwitchToHttps(httpsPort)) {
      navigateTo(httpsScanUrl(httpsPort));
      return;
    }
    setShowAddModal(true);
  };

  const areaMap = useMemo(() => new Map(areas.map((r) => [r.id, r])), [areas]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const unassignedCount = useMemo(() => devices.filter((d) => !d.areaId).length, [devices]);

  const incompleteCount = useMemo(() => devices.filter(isIncomplete).length, [devices]);

  const retiredCount = useMemo(() => devices.filter((d) => d.status === 'retired').length, [devices]);

  const areaOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of devices) {
      if (d.areaId) counts.set(d.areaId, (counts.get(d.areaId) ?? 0) + 1);
    }
    return [
      { value: '__unassigned__', label: 'Unassigned', count: unassignedCount },
      ...areas.map((r) => ({ value: r.id, label: r.name, count: counts.get(r.id) ?? 0 })),
    ];
  }, [devices, areas, unassignedCount]);

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of devices) {
      if (d.categoryId) counts.set(d.categoryId, (counts.get(d.categoryId) ?? 0) + 1);
    }
    return categories.map((c) => ({ value: c.id, label: c.name, count: counts.get(c.id) ?? 0 }));
  }, [devices, categories]);

  // Only offered once the vault holds more than one protocol.
  const protocolOptions = useMemo(() => {
    const counts = new Map<Protocol, number>();
    for (const d of devices) {
      for (const p of new Set(d.codes.map((c) => c.protocol))) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    return (Object.keys(PROTOCOL_LABELS) as Protocol[])
      .filter((p) => counts.has(p))
      .map((p) => ({ value: p, label: PROTOCOL_LABELS[p], count: counts.get(p) ?? 0 }));
  }, [devices]);

  const tagOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of devices) {
      for (const t of d.tags) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
    }
    return tags.map((t) => ({ value: t.name, label: t.name, count: counts.get(t.name) ?? 0 }));
  }, [devices, tags]);

  // The filter state gathered in the shape the shared rules (and the Filters sheet) use.
  const criteria = useMemo<Criteria>(
    () => ({
      search,
      areaIds: selectedAreaIds,
      categoryIds: selectedCategoryIds,
      tagNames: selectedTagNames,
      protocols: selectedProtocols as Protocol[],
      incompleteOnly,
      showRetired,
    }),
    [search, selectedAreaIds, selectedCategoryIds, selectedTagNames, selectedProtocols, incompleteOnly, showRetired]
  );

  const names = useMemo<NameLookup>(
    () => ({
      areaName: (id) => areaMap.get(id)?.name,
      categoryName: (id) => catMap.get(id)?.name,
    }),
    [areaMap, catMap]
  );

  // Tags with how many devices have each, suggested while typing a device's tags.
  const tagSuggestions = useMemo(() => tagOptions.map((o) => ({ name: o.label, count: o.count })), [tagOptions]);

  const filteredDevices = useMemo(
    () => sortDevices(filterDevices(devices, criteria, names), sortBy, names),
    [devices, criteria, names, sortBy]
  );

  const applyCriteria = (c: Criteria) => {
    setIncompleteOnly(c.incompleteOnly);
    setShowRetired(c.showRetired);
    setSelectedAreaIds(c.areaIds);
    setSelectedCategoryIds(c.categoryIds);
    setSelectedTagNames(c.tagNames);
    setSelectedProtocols(c.protocols);
  };

  const countFor = useCallback((c: Criteria) => filterDevices(devices, c, names).length, [devices, names]);

  const closeFilterSheet = useCallback(() => setShowFilterSheet(false), []);

  const groupedByArea = useMemo(() => {
    const groups = new Map<string, { key: string; name: string; devices: Device[] }>();
    for (const d of filteredDevices) {
      const key = d.areaId ?? '__unassigned__';
      const name = d.areaId ? (areaMap.get(d.areaId)?.name ?? 'Unknown area') : 'Unassigned';
      const existing = groups.get(key);
      if (existing) {
        existing.devices.push(d);
      } else {
        groups.set(key, { key, name, devices: [d] });
      }
    }
    return [...groups.values()].sort((a, b) => {
      if (a.key === '__unassigned__') return 1;
      if (b.key === '__unassigned__') return -1;
      return a.name.localeCompare(b.name);
    });
  }, [filteredDevices, areaMap]);

  // Bulk actions are destructive and irreversible, so a selection must never outlive
  // its visibility: changing a filter, the search, or refreshing after an edit can all
  // drop a selected device out of view. Prune so the counter can never exceed the list.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const visible = new Set(filteredDevices.map((d) => d.id));
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [filteredDevices]);

  // The intersection, not the raw Set, is what every bulk action and counter reads from.
  const selectedDevices = useMemo(
    () => filteredDevices.filter((d) => selectedIds.has(d.id)),
    [filteredDevices, selectedIds]
  );

  // Flip through walks through the selection when there is one, otherwise what's on screen.
  const flipDevices = selectMode && selectedDevices.length > 0 ? selectedDevices : filteredDevices;
  const flipScope = useMemo(() => {
    if (selectMode && selectedDevices.length > 0) return `${selectedDevices.length} selected`;
    const parts = [
      ...selectedAreaIds.map((id) => (id === '__unassigned__' ? 'Unassigned' : (areaMap.get(id)?.name ?? id))),
      ...selectedCategoryIds.map((id) => catMap.get(id)?.name ?? id),
      ...selectedTagNames,
      ...selectedProtocols.map((p) => PROTOCOL_LABELS[p as Protocol] ?? p),
      ...(incompleteOnly ? ['Incomplete'] : []),
      ...(search.trim() ? [`“${search.trim()}”`] : []),
    ];
    return parts.length ? parts.join(' · ') : 'All devices';
  }, [
    selectMode,
    selectedDevices.length,
    selectedAreaIds,
    selectedCategoryIds,
    selectedTagNames,
    selectedProtocols,
    incompleteOnly,
    search,
    areaMap,
    catMap,
  ]);

  const toggleAreaCollapse = (areaKey: string) => {
    setCollapsedAreas((prev) => {
      const next = new Set(prev);
      if (next.has(areaKey)) next.delete(areaKey);
      else next.add(areaKey);
      return next;
    });
  };

  const hasActiveFilters =
    incompleteOnly ||
    showRetired ||
    selectedAreaIds.length > 0 ||
    selectedCategoryIds.length > 0 ||
    selectedTagNames.length > 0 ||
    selectedProtocols.length > 0;

  const clearAllFilters = () => {
    setIncompleteOnly(false);
    setShowRetired(false);
    setSelectedAreaIds([]);
    setSelectedCategoryIds([]);
    setSelectedTagNames([]);
    setSelectedProtocols([]);
  };

  const handleUndoDelete = async (ids: string[]) => {
    setNotice(null);
    try {
      const res = await api.restoreDevices(ids);
      await refreshAll();
      if (res.conflicts.length > 0) {
        setNotice({
          kind: 'error',
          message:
            `Restored ${res.restored.length} of ${ids.length}. ${res.conflicts.length} could not come back ` +
            'because another device now uses the same pairing code.',
        });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        message: `Undo failed: ${errorMessage(err, 'request failed')}. The devices are still in Trash (Settings → Trash).`,
      });
    }
  };

  const toggleSelected = (device: Device) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(device.id)) next.delete(device.id);
      else next.add(device.id);
      return next;
    });
  };

  // The card a Shift-click range starts from: the last one clicked or long-pressed.
  const selectAnchor = useRef<string | null>(null);

  const exitSelect = useCallback(() => {
    setSelectMode(false);
    setSelectedIds(new Set());
    selectAnchor.current = null;
  }, []);

  /** Starts selecting with this device picked (Cmd/Ctrl-click or a long-press). */
  const startSelectWith = (device: Device) => {
    setSelectMode(true);
    setSelectedIds(new Set([device.id]));
    selectAnchor.current = device.id;
  };

  // Cards in the order they're on screen, for Shift-click ranges: grouped by area when
  // that sort is on, and without the cards of collapsed areas.
  const visibleOrder = useMemo(
    () =>
      sortBy === 'area' ? groupedByArea.flatMap((g) => (collapsedAreas.has(g.key) ? [] : g.devices)) : filteredDevices,
    [sortBy, groupedByArea, collapsedAreas, filteredDevices]
  );

  const handleCardActivate = (device: Device, mods: CardModifiers) => {
    if (!selectMode) {
      if (mods.toggle || mods.range) startSelectWith(device);
      else setActiveDevice(device);
      return;
    }
    const anchorIndex = visibleOrder.findIndex((d) => d.id === selectAnchor.current);
    const index = visibleOrder.findIndex((d) => d.id === device.id);
    if (mods.range && anchorIndex >= 0 && index >= 0) {
      const [from, to] = anchorIndex < index ? [anchorIndex, index] : [index, anchorIndex];
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const d of visibleOrder.slice(from, to + 1)) next.add(d.id);
        return next;
      });
    } else {
      toggleSelected(device);
    }
    selectAnchor.current = device.id;
  };

  // Escape leaves selecting, unless a dialog is open: then Escape belongs to the dialog.
  const overlayOpen =
    showAddModal ||
    Boolean(activeDevice) ||
    Boolean(editingDevice) ||
    showBulkEditModal ||
    showMergeModal ||
    showFilterSheet ||
    flippingThrough;
  useEffect(() => {
    if (!selectMode || overlayOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) exitSelect();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selectMode, overlayOpen, exitSelect]);

  const handleCardLongPress = (device: Device) => {
    if (!selectMode) {
      startSelectWith(device);
      return;
    }
    setSelectedIds((prev) => new Set(prev).add(device.id));
    selectAnchor.current = device.id;
  };

  const handleBulkDelete = async () => {
    const targets = selectedDevices;
    if (targets.length === 0) return;

    const shown = targets.slice(0, 5);
    const retention = meta?.trashRetentionDays ?? 30;
    const confirmed = await confirm({
      title: `Move ${targets.length} device${targets.length === 1 ? '' : 's'} to Trash?`,
      message: (
        <>
          <ul className="list-disc pl-5">
            {shown.map((d) => (
              <li key={d.id}>{describeDevice(d)}</li>
            ))}
            {targets.length > shown.length && <li>…and {targets.length - shown.length} more</li>}
          </ul>
          <p>You can restore them from Settings › Trash for {retention} days. After that they’re deleted for good.</p>
        </>
      ),
      confirmLabel: 'Move to Trash',
      destructive: true,
    });
    if (!confirmed) return;

    const ids = targets.map((d) => d.id);
    try {
      const res = await api.bulkDeleteDevices(ids);
      exitSelect();
      setNotice({
        kind: 'info',
        message: `Moved ${res.deleted} device${res.deleted === 1 ? '' : 's'} to Trash.`,
        undoIds: ids,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: `Delete failed: ${errorMessage(err, 'request failed')}. Nothing was moved.`,
      });
    }
    await refreshAll();
  };

  const handleDeleteDevice = async (device: Device) => {
    const retention = meta?.trashRetentionDays ?? 30;
    const confirmed = await confirm({
      title: `Move ${describeDevice(device)} to Trash?`,
      message: `You can restore it from Settings › Trash for ${retention} days.`,
      confirmLabel: 'Move to Trash',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteDevice(device.id);
      setActiveDevice(null);
      setNotice({ kind: 'info', message: `Moved ${describeDevice(device)} to Trash.`, undoIds: [device.id] });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: `Couldn't delete ${describeDevice(device)}: ${errorMessage(err, 'request failed')}`,
      });
    }
    await refreshAll();
  };

  if (locked) {
    return <UnlockScreen onUnlocked={() => void refreshAll()} />;
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div
          role="alert"
          className="w-full max-w-sm bg-white dark:bg-night-850 border border-slate-200 dark:border-night-700 rounded-2xl p-6 shadow-xl space-y-3 text-center">
          <AlertCircle className="w-8 h-8 mx-auto text-amber-500" />
          <h1 className="font-semibold text-sm">Couldn't reach PairBasket</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 break-words">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoadError(null);
              setLoading(true);
              void refreshAll();
            }}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 cursor-pointer">
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Navbar */}
      <header className="no-print sticky top-0 z-20 border-b border-slate-200 dark:border-night-700 bg-white/85 dark:bg-night-850/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center text-white shadow-xs bg-brand-600">
              <BrandMark className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-sm leading-tight tracking-tight truncate">PairBasket</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 leading-tight truncate">
                {meta ? `v${meta.appVersion} · ${meta.deviceCount} devices` : 'Loading...'}
              </div>
            </div>
          </div>

          {/* Search Desktop */}
          <div className="hidden md:flex flex-1 max-w-md relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                // Searching is for devices: from Settings it goes back to them.
                if (settingsView) navigateSettings(null);
              }}
              placeholder="Search devices, areas, manual codes, notes..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-night-700 bg-slate-100 dark:bg-night-800 focus:outline-none focus:ring-2 focus:ring-brand-500/40"
            />
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setFlippingThrough(true)}
              disabled={filteredDevices.length === 0}
              className="px-2.5 sm:px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-night-700 bg-slate-100 dark:bg-night-800 hover:opacity-90 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer disabled:cursor-default"
              title="Walk through the codes on screen one at a time, to pair them in a row">
              <GalleryHorizontalEnd className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Flip through</span>
            </button>

            <button
              type="button"
              onClick={() => {
                navigateSettings(null);
                setPrintMode((p) => !p);
              }}
              className="px-2.5 sm:px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-night-700 bg-slate-100 dark:bg-night-800 hover:opacity-90 flex items-center gap-1.5 cursor-pointer"
              title="Printable reference sheet">
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{printMode && !settingsView ? 'Devices' : 'Print sheet'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (settingsView) {
                  navigateSettings(null);
                  return;
                }
                exitSelect();
                setPrintMode(false);
                navigateSettings({ section: null });
              }}
              aria-pressed={Boolean(settingsView)}
              className={`p-2 rounded-lg border hover:opacity-90 cursor-pointer ${
                settingsView
                  ? 'bg-brand-500/15 border-brand-500 text-brand-600 dark:text-brand-400'
                  : 'border-slate-200 dark:border-night-700 bg-slate-100 dark:bg-night-800'
              }`}
              title="Settings: areas, backups, Trash, the mobile app, appearance"
              aria-label="Settings">
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={openAddModal}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 flex items-center gap-1.5 shadow-xs cursor-pointer">
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
        </div>
      </header>

      {settingsView ? (
        <SettingsPage
          areas={areas}
          categories={categories}
          tags={tags}
          devices={devices}
          trashRetentionDays={meta?.trashRetentionDays ?? 30}
          theme={preference}
          onThemeChange={setPreference}
          section={settingsView.section}
          onNavigate={(section) => navigateSettings({ section })}
          onClose={() => navigateSettings(null)}
          onChanged={() => void refreshAll()}
        />
      ) : printMode ? (
        <PrintSheet
          devices={filteredDevices}
          areas={areas}
          categories={categories}
          onBack={() => setPrintMode(false)}
        />
      ) : (
        <main
          className={`no-print flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 space-y-5 ${
            selectMode ? 'pb-40 sm:pb-28' : ''
          }`}>
          {/* Filter Bar & View Controls */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              {/* Scrolls sideways when narrow. The padding (taken back by the negative margin) leaves
                  room for a chip's focus ring, which the scrolling row would otherwise clip. */}
              <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar min-w-0 p-1 -mx-1 -my-0.5">
                {/* Phones: every filter in one sheet instead of a row of menus that scrolls
                    off-screen. Incomplete and Sort stay in the bar. */}
                <button
                  type="button"
                  onClick={() => setShowFilterSheet(true)}
                  className={`sm:hidden shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer ${
                    activeFilterCount(criteria) > 0
                      ? 'bg-brand-500/15 border-brand-500 text-brand-600 dark:text-brand-400'
                      : 'bg-white dark:bg-night-850 border-slate-200 dark:border-night-700 text-slate-700 dark:text-slate-200'
                  }`}>
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>
                    Filters
                    {activeFilterCount(criteria) > 0 && ` (${activeFilterCount(criteria)})`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={clearAllFilters}
                  aria-pressed={!hasActiveFilters}
                  className={`hidden sm:block shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    !hasActiveFilters
                      ? 'bg-brand-500/15 border-brand-500 text-brand-600 dark:text-brand-400'
                      : 'bg-white dark:bg-night-850 border-slate-200 dark:border-night-700 text-slate-600 dark:text-slate-400'
                  }`}>
                  <span>All</span>
                  <span className="hidden sm:inline"> ({devices.length})</span>
                </button>

                {incompleteCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setIncompleteOnly((prev) => !prev)}
                    title={`${incompleteCount} incomplete device${incompleteCount === 1 ? '' : 's'}`}
                    aria-label={`${incompleteCount} incomplete device${incompleteCount === 1 ? '' : 's'}`}
                    className={`shrink-0 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1 cursor-pointer ${
                      incompleteOnly
                        ? 'bg-amber-500/15 border-amber-500 text-amber-600 dark:text-amber-400'
                        : 'bg-white dark:bg-night-850 border-slate-200 dark:border-night-700 text-slate-600 dark:text-slate-400'
                    }`}>
                    <AlertCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="sm:hidden font-semibold tabular-nums">{incompleteCount}</span>
                    <span className="hidden sm:inline">Incomplete ({incompleteCount})</span>
                  </button>
                )}

                <div className="hidden sm:contents">
                  <MultiSelectDropdown
                    label="Areas"
                    options={areaOptions}
                    selected={selectedAreaIds}
                    onChange={setSelectedAreaIds}
                  />

                  <MultiSelectDropdown
                    label="Categories"
                    options={categoryOptions}
                    selected={selectedCategoryIds}
                    onChange={setSelectedCategoryIds}
                  />

                  {tags.length > 0 && (
                    <MultiSelectDropdown
                      label="Tags"
                      options={tagOptions}
                      selected={selectedTagNames}
                      onChange={setSelectedTagNames}
                    />
                  )}

                  {(protocolOptions.length > 1 || selectedProtocols.length > 0) && (
                    <MultiSelectDropdown
                      label="Protocols"
                      options={protocolOptions}
                      selected={selectedProtocols}
                      onChange={setSelectedProtocols}
                    />
                  )}

                  {retiredCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowRetired((prev) => !prev)}
                      aria-pressed={showRetired}
                      className={`shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                        showRetired
                          ? 'bg-brand-500/15 border-brand-500 text-brand-600 dark:text-brand-400'
                          : 'bg-white dark:bg-night-850 border-slate-200 dark:border-night-700 text-slate-600 dark:text-slate-400'
                      }`}>
                      Retired ({retiredCount})
                    </button>
                  )}
                </div>

                <div className="relative shrink-0">
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortBy)}
                    aria-label="Sort devices"
                    className="appearance-none pl-2.5 pr-7 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-night-700 bg-white dark:bg-night-850 text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500">
                    <option value="updated">Sort: Updated</option>
                    <option value="name">Sort: Name</option>
                    <option value="newest">Sort: Newest</option>
                    <option value="area">Group by area</option>
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div className="shrink-0 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
                  title={
                    selectMode
                      ? 'Stop selecting (Esc)'
                      : `Select devices to edit, merge or delete. Shortcut: ${isTouchDevice() ? 'press and hold a device' : `${navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}-click a device`}.`
                  }
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    selectMode
                      ? 'bg-brand-500/15 border-brand-500 text-brand-600 dark:text-brand-400'
                      : 'bg-white dark:bg-night-850 border-slate-200 dark:border-night-700 text-slate-700 dark:text-slate-200'
                  }`}>
                  {selectMode ? 'Cancel' : 'Select'}
                </button>
              </div>
            </div>

            {hasActiveFilters && (
              <div className="flex flex-wrap items-center gap-1.5">
                {incompleteOnly && (
                  <button
                    type="button"
                    onClick={() => setIncompleteOnly(false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 cursor-pointer">
                    <span>Incomplete</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {selectedAreaIds.map((rid) => (
                  <button
                    key={rid}
                    type="button"
                    onClick={() => setSelectedAreaIds((prev) => prev.filter((id) => id !== rid))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/30 cursor-pointer">
                    <span>Area: {rid === '__unassigned__' ? 'Unassigned' : (areaMap.get(rid)?.name ?? rid)}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
                {selectedCategoryIds.map((cid) => (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => setSelectedCategoryIds((prev) => prev.filter((id) => id !== cid))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/30 cursor-pointer">
                    <span>Category: {catMap.get(cid)?.name ?? cid}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
                {selectedTagNames.map((tname) => (
                  <button
                    key={tname}
                    type="button"
                    onClick={() => setSelectedTagNames((prev) => prev.filter((t) => t !== tname))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/30 cursor-pointer">
                    <span>Tag: {tname}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
                {selectedProtocols.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setSelectedProtocols((prev) => prev.filter((x) => x !== p))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/30 cursor-pointer">
                    <span>Protocol: {PROTOCOL_LABELS[p as Protocol]}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer">
                  Clear all
                </button>
              </div>
            )}
          </div>

          {/* Mobile Search */}
          <div className="md:hidden relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search devices, areas, codes..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-night-700 bg-white dark:bg-night-850"
            />
          </div>

          {/* Device grid / Empty State */}
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">Loading your devices...</div>
          ) : filteredDevices.length === 0 ? (
            <div className="py-16 px-4 text-center rounded-2xl border border-dashed border-slate-300 dark:border-night-700 bg-white/50 dark:bg-night-850/50 space-y-3">
              <QrCode className="w-10 h-10 mx-auto text-slate-400" />
              <div className="text-sm font-semibold">
                {devices.length === 0 ? 'Your PairBasket is empty' : 'No matching devices'}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {devices.length === 0
                  ? 'Scan a Matter QR sticker with your camera, upload a photo of a box label, or type an 11/21-digit setup code to get started.'
                  : 'Try clearing your search or switching area/category filters.'}
              </p>
              {devices.length === 0 && (
                <button
                  type="button"
                  onClick={openAddModal}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 cursor-pointer">
                  Scan your first code
                </button>
              )}
            </div>
          ) : sortBy === 'area' ? (
            <div className="space-y-5">
              {groupedByArea.map((group) => {
                const isCollapsed = collapsedAreas.has(group.key);
                return (
                  <section key={group.key} className="space-y-3">
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200 dark:border-night-700">
                      <button
                        type="button"
                        onClick={() => toggleAreaCollapse(group.key)}
                        className="flex items-center gap-2 text-left cursor-pointer group">
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200" />
                        )}
                        <h2 className="text-sm font-semibold">{group.name}</h2>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-night-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-night-700">
                          {group.devices.length}
                        </span>
                      </button>
                      {selectMode && (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              for (const d of group.devices) next.add(d.id);
                              return next;
                            })
                          }
                          className="text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline cursor-pointer">
                          Select area
                        </button>
                      )}
                    </div>
                    {!isCollapsed && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {group.devices.map((d) => (
                          <DeviceCard
                            key={d.id}
                            device={d}
                            area={d.areaId ? areaMap.get(d.areaId) : undefined}
                            category={d.categoryId ? catMap.get(d.categoryId) : undefined}
                            selectMode={selectMode}
                            selected={selectedIds.has(d.id)}
                            onActivate={handleCardActivate}
                            onLongPress={handleCardLongPress}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredDevices.map((d) => (
                <DeviceCard
                  key={d.id}
                  device={d}
                  area={d.areaId ? areaMap.get(d.areaId) : undefined}
                  category={d.categoryId ? catMap.get(d.categoryId) : undefined}
                  selectMode={selectMode}
                  selected={selectedIds.has(d.id)}
                  onActivate={handleCardActivate}
                  onLongPress={handleCardLongPress}
                />
              ))}
            </div>
          )}
        </main>
      )}

      {selectMode && !printMode && !settingsView && (
        // Fades the cards out behind the bar, so it reads as above the page, not part of it.
        <div
          aria-hidden="true"
          className="no-print pointer-events-none fixed inset-x-0 bottom-0 h-32 z-20 bg-linear-to-t from-slate-50 via-slate-50/80 to-transparent dark:from-night-900 dark:via-night-900/80"
        />
      )}
      {selectMode && !printMode && !settingsView && (
        <div className="no-print fixed bottom-[max(1rem,env(safe-area-inset-bottom))] inset-x-4 max-w-2xl mx-auto z-30">
          {/* A raised panel (lighter than the cards, edged like a selected card). */}
          <div className="bg-white dark:bg-night-750 border border-brand-500/60 dark:border-brand-400/50 rounded-2xl shadow-2xl shadow-slate-900/20 dark:shadow-black/60 ring-1 ring-black/5 dark:ring-black/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-3 min-h-7">
              <span className="text-sm font-semibold" aria-live="polite">
                {selectedDevices.length > 0
                  ? `${selectedDevices.length} selected`
                  : isTouchDevice()
                    ? 'Tap devices to select them'
                    : 'Click devices to select them · Shift-click for a range'}
              </span>
              {selectedDevices.length < filteredDevices.length && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(filteredDevices.map((d) => d.id)))}
                  className="text-brand-600 dark:text-brand-400 hover:underline cursor-pointer">
                  Select all ({filteredDevices.length})
                </button>
              )}
              {selectedDevices.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-slate-500 hover:text-slate-800 dark:text-slate-400 cursor-pointer">
                  Clear
                </button>
              )}
            </div>

            {/* Equal widths on a phone, so the bar never wraps unevenly. */}
            <div className="grid grid-cols-3 sm:flex items-center gap-2">
              <button
                type="button"
                disabled={selectedDevices.length === 0}
                onClick={() => setShowBulkEditModal(true)}
                className="px-3 py-2 sm:py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-40 text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed">
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                disabled={selectedDevices.length < 2}
                onClick={() => setShowMergeModal(true)}
                title="Combine devices saved twice, such as one per sticker"
                className="px-3 py-2 sm:py-1.5 rounded-lg border border-slate-300 dark:border-night-500 disabled:opacity-40 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed">
                <Merge className="w-3.5 h-3.5" />
                <span>Merge</span>
              </button>
              <button
                type="button"
                disabled={selectedDevices.length === 0}
                onClick={() => void handleBulkDelete()}
                className="px-3 py-2 sm:py-1.5 rounded-lg bg-red-600/10 hover:bg-red-600/20 disabled:opacity-40 text-red-600 dark:text-red-400 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed">
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {flippingThrough && (
        <FlipThrough
          devices={flipDevices}
          areas={areas}
          protocols={selectedProtocols}
          scope={flipScope}
          onClose={() => setFlippingThrough(false)}
        />
      )}

      {showFilterSheet && (
        <FilterSheet
          criteria={criteria}
          choices={{
            areas: areaOptions,
            categories: categoryOptions,
            tags: tagOptions,
            protocols: protocolOptions,
            incomplete: incompleteCount,
            retired: retiredCount,
          }}
          countFor={countFor}
          onApply={applyCriteria}
          onClose={closeFilterSheet}
        />
      )}

      {showBulkEditModal && (
        <BulkEditModal
          tagSuggestions={tagSuggestions}
          selectedIds={selectedDevices.map((d) => d.id)}
          areas={areas}
          categories={categories}
          onClose={() => setShowBulkEditModal(false)}
          onSaved={() => {
            setShowBulkEditModal(false);
            exitSelect();
            void refreshAll();
          }}
          onTaxonomyChanged={() => void refreshAll()}
        />
      )}

      {showAddModal && (
        <AddScanModal
          tagSuggestions={tagSuggestions}
          areas={areas}
          categories={categories}
          httpsPort={httpsPort}
          onClose={() => setShowAddModal(false)}
          onSaved={() => void refreshAll()}
          onTaxonomyChanged={() => void refreshAll()}
          onReviewIncomplete={() => {
            setShowAddModal(false);
            clearAllFilters();
            setSearch('');
            setIncompleteOnly(true);
          }}
        />
      )}

      {activeDevice && (
        <RepairModal
          device={activeDevice}
          area={activeDevice.areaId ? areaMap.get(activeDevice.areaId) : undefined}
          category={activeDevice.categoryId ? catMap.get(activeDevice.categoryId) : undefined}
          onClose={() => setActiveDevice(null)}
          onEdit={(dev) => {
            setActiveDevice(null);
            setEditingDevice(dev);
          }}
          onDelete={(dev) => void handleDeleteDevice(dev)}
        />
      )}

      {editingDevice && (
        <EditDeviceModal
          tagSuggestions={tagSuggestions}
          device={editingDevice}
          areas={areas}
          categories={categories}
          onClose={() => setEditingDevice(null)}
          onSaved={() => {
            setEditingDevice(null);
            void refreshAll();
          }}
          onTaxonomyChanged={() => void refreshAll()}
          httpsPort={httpsPort}
          startAddingCode={addCodeOnOpen}
        />
      )}

      {showMergeModal && selectedDevices.length >= 2 && (
        <MergeModal
          devices={selectedDevices}
          areas={areas}
          onClose={() => setShowMergeModal(false)}
          onMerged={(merged, removed) => {
            setShowMergeModal(false);
            exitSelect();
            setNotice({
              kind: 'info',
              message: `Merged into ${describeDevice(merged)}. ${
                removed === 1 ? 'The other device is' : `The other ${removed} are`
              } in Trash as a backup.`,
            });
            void refreshAll();
          }}
        />
      )}

      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`no-print fixed top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md flex items-start gap-3 px-4 py-3 rounded-xl shadow-2xl border text-xs ${
            notice.kind === 'error'
              ? 'bg-red-50 dark:bg-[#2a1718] border-red-300 dark:border-red-900 text-red-700 dark:text-red-300'
              : 'bg-white dark:bg-night-850 border-slate-200 dark:border-night-700'
          }`}>
          {notice.kind === 'error' && <AlertCircle className="w-4 h-4 shrink-0 mt-px" />}
          <span className="flex-1 break-words">{notice.message}</span>
          {notice.undoIds && (
            <button
              type="button"
              onClick={() => void handleUndoDelete(notice.undoIds!)}
              className="shrink-0 font-semibold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer">
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss"
            className="shrink-0 text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
