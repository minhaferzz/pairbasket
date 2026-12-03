import { ApiClientError, NO_CRITERIA, deviceTitle, plural, type Device } from '@pairbasket/shared';
import { AlertCircle } from 'lucide-react';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AddScanModal } from './components/AddScanModal.js';
import { AppHeader, SearchField } from './components/AppHeader.js';
import { BulkEditModal } from './components/BulkEditModal.js';
import { Button } from './components/Button.js';
import { ConfirmProvider, useConfirm } from './components/Confirm.js';
import { DeviceGrid } from './components/DeviceGrid.js';
import { EditDeviceModal } from './components/EditDeviceModal.js';
import { FilterBar } from './components/FilterBar.js';
import { FilterSheet } from './components/FilterSheet.js';
import { FlipThrough } from './components/FlipThrough.js';
import { MergeModal } from './components/MergeModal.js';
import { PrintSheet } from './components/PrintSheet.js';
import { RepairModal } from './components/RepairModal.js';
import { SelectionBar } from './components/SelectionBar.js';
import { SettingsPage } from './components/settings/SettingsPage.js';
import { Toast, type ToastMessage } from './components/Toast.js';
import { UnlockScreen } from './components/UnlockScreen.js';
import { useDeviceFilters } from './hooks/useDeviceFilters.js';
import { useSelection } from './hooks/useSelection.js';
import { useTheme } from './hooks/useTheme.js';
import { api, setUnauthorizedHandler } from './lib/api.js';
import { createQueryClient, useAreas, useCategories, useDevices, useMeta, useTags } from './lib/queries.js';
import {
  canSwitchToHttps,
  clearScanParam,
  httpsScanUrl,
  isTouchDevice,
  navigateTo,
  probeHttpsTrusted,
  readScanParam,
  type ScanTarget,
} from './lib/secureScan.js';
import { useSettingsRoute } from './lib/settingsRoute.js';

/** An empty list that stays the same object, so memos over a list don't rerun while it loads. */
const NONE: never[] = [];

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** The app, with the confirmation dialogs its screens ask for. */
export function App() {
  // One cache per app: the tests render several, and each starts empty.
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <ConfirmProvider>
        <AppContent />
      </ConfirmProvider>
    </QueryClientProvider>
  );
}

function AppContent() {
  const confirm = useConfirm();
  const { preference, setPreference } = useTheme();
  const queryClient = useQueryClient();
  const metaQuery = useMeta();
  const devicesQuery = useDevices();
  const areasQuery = useAreas();
  const categoriesQuery = useCategories();
  const tagsQuery = useTags();
  const meta = metaQuery.data ?? null;
  const devices = devicesQuery.data ?? NONE;
  const areas = areasQuery.data ?? NONE;
  const categories = categoriesQuery.data ?? NONE;
  const tags = tagsQuery.data ?? NONE;
  const loading = devicesQuery.isPending;

  // A locked vault is not a failure — it is the normal first contact under AUTH_MODE=apikey,
  // and must never be mistaken for an empty or broken vault. Signed out mid-session (the key
  // was rotated, the session expired), any request says so too.
  const [signedOut, setSignedOut] = useState(false);
  const failed = [metaQuery, devicesQuery, areasQuery, categoriesQuery, tagsQuery].find((q) => q.error)?.error;
  const locked = signedOut || (failed instanceof ApiClientError && failed.status === 401);
  const loadError = failed && !locked ? errorMessage(failed, 'Could not reach PairBasket.') : null;

  const [collapsedAreas, setCollapsedAreas] = useState<Set<string>>(() => new Set());
  const [printMode, setPrintMode] = useState(false);
  const [flippingThrough, setFlippingThrough] = useState(false);
  const [showFilterSheet, setShowFilterSheet] = useState(false);

  // Arrived from the switch to HTTPS (?scan=camera): open the scanner straight away, or, for a
  // code being added to a saved device, its Edit dialog with "Add another code" showing once
  // the devices have loaded. Read once while rendering; the address is tidied after.
  const [scanRequest] = useState(readScanParam);
  useEffect(() => {
    if (scanRequest) clearScanParam();
  }, [scanRequest]);
  const [showAddModal, setShowAddModal] = useState(() => scanRequest !== null && !scanRequest.target);
  const [scanTarget, setScanTarget] = useState<ScanTarget | null>(scanRequest?.target ?? null);
  // Settings is a page with its own address (#settings, #settings/trash), not a dialog.
  const [settingsView, navigateSettings] = useSettingsRoute();
  const [activeDevice, setActiveDevice] = useState<Device | null>(null);
  /** The device in the Edit dialog, and whether it opens adding a code (from the scan switch). */
  const [editing, setEditing] = useState<{ device: Device; addingCode?: boolean } | null>(null);
  const [showBulkEditModal, setShowBulkEditModal] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [notice, setNotice] = useState<ToastMessage | null>(null);
  const dismissNotice = useCallback(() => setNotice(null), []);

  /** Reads every list again. (The next steps replace this with a refresh of just what changed.) */
  const refreshAll = useCallback(() => queryClient.invalidateQueries(), [queryClient]);

  // Signed out mid-session (the key was rotated, the session expired): back to the unlock
  // screen, rather than an error on whatever was being done.
  useEffect(() => {
    setUnauthorizedHandler(() => setSignedOut(true));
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

  const vaultLoaded = meta !== null && !(devices.length === 0 && meta.deviceCount > 0);
  if (scanTarget && vaultLoaded) {
    setScanTarget(null);
    const device = devices.find((d) => d.id === scanTarget.deviceId);
    if (device) setEditing({ device, addingCode: true });
    else setNotice({ kind: 'error', message: 'That device no longer exists.' });
  }

  const openAddModal = () => {
    if (httpsTrusted && canSwitchToHttps(httpsPort)) {
      navigateTo(httpsScanUrl(httpsPort));
      return;
    }
    setShowAddModal(true);
  };

  const filters = useDeviceFilters({ devices, areas, categories, tags });
  const { criteria, filtered: filteredDevices, areaMap, catMap } = filters;

  // Tags with how many devices have each, suggested while typing a device's tags.
  const tagSuggestions = useMemo(
    () => filters.choices.tags.map((o) => ({ name: o.label, count: o.count })),
    [filters.choices.tags]
  );

  // Cards in the order they're on screen, for Shift-click ranges: grouped by area when
  // that sort is on, and without the cards of collapsed areas.
  const byArea = filters.sortBy === 'area';
  const visibleOrder = useMemo(
    () => (byArea ? filters.groups.flatMap((g) => (collapsedAreas.has(g.key) ? [] : g.devices)) : filteredDevices),
    [byArea, filters.groups, collapsedAreas, filteredDevices]
  );

  const overlayOpen =
    showAddModal ||
    Boolean(activeDevice) ||
    Boolean(editing) ||
    showBulkEditModal ||
    showMergeModal ||
    showFilterSheet ||
    flippingThrough;
  const selection = useSelection({
    visible: filteredDevices,
    order: visibleOrder,
    escapeLeaves: !overlayOpen,
    onOpen: setActiveDevice,
  });
  const selectedDevices = selection.selected;

  // Flip through walks through the selection when there is one, otherwise what's on screen.
  const flipSelection = selection.selecting && selectedDevices.length > 0;
  const flipDevices = flipSelection ? selectedDevices : filteredDevices;
  const flipScope = flipSelection ? `${selectedDevices.length} selected` : filters.scope;

  const toggleAreaCollapse = (areaKey: string) => {
    setCollapsedAreas((prev) => {
      const next = new Set(prev);
      if (next.has(areaKey)) next.delete(areaKey);
      else next.add(areaKey);
      return next;
    });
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

  const handleBulkDelete = async () => {
    const targets = selectedDevices;
    if (targets.length === 0) return;

    const shown = targets.slice(0, 5);
    const retention = meta?.trashRetentionDays ?? 30;
    const confirmed = await confirm({
      title: `Move ${plural(targets.length, 'device')} to Trash?`,
      message: (
        <>
          <ul className="list-disc pl-5">
            {shown.map((d) => (
              <li key={d.id}>{deviceTitle(d)}</li>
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
      selection.exit();
      setNotice({
        kind: 'info',
        message: `Moved ${plural(res.deleted, 'device')} to Trash.`,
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
      title: `Move ${deviceTitle(device)} to Trash?`,
      message: `You can restore it from Settings › Trash for ${retention} days.`,
      confirmLabel: 'Move to Trash',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteDevice(device.id);
      setActiveDevice(null);
      setNotice({ kind: 'info', message: `Moved ${deviceTitle(device)} to Trash.`, undoIds: [device.id] });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: `Couldn't delete ${deviceTitle(device)}: ${errorMessage(err, 'request failed')}`,
      });
    }
    await refreshAll();
  };

  if (locked) {
    return (
      <UnlockScreen
        onUnlocked={() => {
          setSignedOut(false);
          void queryClient.resetQueries();
        }}
      />
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div
          role="alert"
          className="w-full max-w-sm bg-surface border border-line rounded-2xl p-6 shadow-xl space-y-3 text-center">
          <AlertCircle className="w-8 h-8 mx-auto text-amber-500" />
          <h1 className="font-semibold text-sm">Couldn't reach PairBasket</h1>
          <p className="text-xs text-muted wrap-break-word">{loadError}</p>
          <Button onClick={() => void queryClient.resetQueries()} variant="primary">
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <AppHeader
        subtitle={meta ? `v${meta.appVersion} · ${meta.deviceCount} devices` : 'Loading...'}
        search={criteria.search}
        onSearch={(search) => {
          filters.update({ search });
          // Searching is for devices: from Settings it goes back to them.
          if (settingsView) navigateSettings(null);
        }}
        canFlip={filteredDevices.length > 0}
        onFlip={() => setFlippingThrough(true)}
        printing={printMode && !settingsView}
        onPrint={() => {
          navigateSettings(null);
          setPrintMode((p) => !p);
        }}
        inSettings={Boolean(settingsView)}
        onSettings={() => {
          if (settingsView) {
            navigateSettings(null);
            return;
          }
          selection.exit();
          setPrintMode(false);
          navigateSettings({ section: null });
        }}
        onAdd={openAddModal}
      />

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
            selection.selecting ? 'pb-40 sm:pb-28' : ''
          }`}>
          <FilterBar
            filters={filters}
            total={devices.length}
            hasTags={tags.length > 0}
            selecting={selection.selecting}
            onToggleSelect={() => (selection.selecting ? selection.exit() : selection.start())}
            onOpenSheet={() => setShowFilterSheet(true)}
          />

          <div className="md:hidden">
            <SearchField
              value={criteria.search}
              onChange={(search) => filters.update({ search })}
              placeholder="Search devices, areas, codes..."
            />
          </div>

          <DeviceGrid
            loading={loading}
            total={devices.length}
            devices={filteredDevices}
            groups={filters.groups}
            byArea={byArea}
            collapsed={collapsedAreas}
            onToggleArea={toggleAreaCollapse}
            areaMap={areaMap}
            catMap={catMap}
            selection={selection}
            onAdd={openAddModal}
          />
        </main>
      )}

      {selection.selecting && !printMode && !settingsView && (
        <SelectionBar
          selection={selection}
          visible={filteredDevices}
          onEdit={() => setShowBulkEditModal(true)}
          onMerge={() => setShowMergeModal(true)}
          onDelete={() => void handleBulkDelete()}
        />
      )}

      {flippingThrough && (
        <FlipThrough
          devices={flipDevices}
          areas={areas}
          protocols={criteria.protocols}
          scope={flipScope}
          onClose={() => setFlippingThrough(false)}
        />
      )}

      {showFilterSheet && (
        <FilterSheet
          criteria={criteria}
          choices={filters.choices}
          countFor={filters.countFor}
          onApply={filters.applyFilters}
          onClose={() => setShowFilterSheet(false)}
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
            selection.exit();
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
            filters.update({ ...NO_CRITERIA, incompleteOnly: true });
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
            setEditing({ device: dev });
          }}
          onDelete={(dev) => void handleDeleteDevice(dev)}
        />
      )}

      {editing && (
        <EditDeviceModal
          tagSuggestions={tagSuggestions}
          device={editing.device}
          areas={areas}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refreshAll();
          }}
          onTaxonomyChanged={() => void refreshAll()}
          httpsPort={httpsPort}
          startAddingCode={editing.addingCode ?? false}
        />
      )}

      {showMergeModal && selectedDevices.length >= 2 && (
        <MergeModal
          devices={selectedDevices}
          areas={areas}
          onClose={() => setShowMergeModal(false)}
          onMerged={(merged, removed) => {
            setShowMergeModal(false);
            selection.exit();
            setNotice({
              kind: 'info',
              message: `Merged into ${deviceTitle(merged)}. ${
                removed === 1 ? 'The other device is' : `The other ${removed} are`
              } in Trash as a backup.`,
            });
            void refreshAll();
          }}
        />
      )}

      {notice && <Toast toast={notice} onDismiss={dismissNotice} onUndo={(ids) => void handleUndoDelete(ids)} />}
    </div>
  );
}
