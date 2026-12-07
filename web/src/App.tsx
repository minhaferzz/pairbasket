import {
  ApiClientError,
  HOME_ASSISTANT_SOURCE,
  NO_CRITERIA,
  deviceTitle,
  plural,
  type Device,
} from '@pairbasket/shared';
import { AlertCircle } from 'lucide-react';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AddScanModal } from './components/AddScanModal.js';
import { AppHeader, SearchField } from './components/AppHeader.js';
import { BulkEditModal } from './components/BulkEditModal.js';
import { Button, TextButton } from './components/Button.js';
import { ConfirmProvider, useConfirm } from './components/Confirm.js';
import { DeviceGrid } from './components/DeviceGrid.js';
import { EditDeviceModal } from './components/EditDeviceModal.js';
import { FilterBar } from './components/FilterBar.js';
import { FilterSheet } from './components/FilterSheet.js';
import { FlipThrough } from './components/FlipThrough.js';
import { NotificationsMenu } from './components/NotificationsMenu.js';
import { MergeModal } from './components/MergeModal.js';
import { Notice } from './components/Notice.js';
import { PrintSheet } from './components/PrintSheet.js';
import { RepairModal } from './components/RepairModal.js';
import { SelectionBar } from './components/SelectionBar.js';
import { SettingsPage } from './components/settings/SettingsPage.js';
import { findLinkedDevice, missingDeviceMessage, useDeviceLink } from './lib/deviceRoute.js';
import { Toast, type ToastMessage } from './components/Toast.js';
import { UnlockScreen } from './components/UnlockScreen.js';
import { useDeviceFilters } from './hooks/useDeviceFilters.js';
import { useSelection } from './hooks/useSelection.js';
import { useTheme } from './hooks/useTheme.js';
import { setUnauthorizedHandler } from './lib/api.js';
import { useBulkDeleteDevices, useDeleteDevice, useRestoreDevices } from './lib/mutations.js';
import {
  NONE,
  createQueryClient,
  useAreas,
  useCategories,
  useDevices,
  useMeta,
  useServerSettings,
  useTags,
} from './lib/queries.js';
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
  // A locked vault is not a failure — it is the normal first contact under AUTH_MODE=apikey,
  // and must never be mistaken for an empty or broken vault. Signed out mid-session (the key
  // was rotated, the session expired), any request says so too. While signed out nothing is
  // read, not even when the tab comes back into focus.
  const [signedOut, setSignedOut] = useState(false);
  const live = { enabled: !signedOut };
  const metaQuery = useMeta(live);
  const devicesQuery = useDevices(live);
  const areasQuery = useAreas(live);
  const categoriesQuery = useCategories(live);
  const tagsQuery = useTags(live);
  const settings = useServerSettings({
    enabled: !signedOut && !(metaQuery.error instanceof ApiClientError && metaQuery.error.status === 401),
  }).data;
  const meta = metaQuery.data ?? null;
  const devices = devicesQuery.data ?? NONE;
  const areas = areasQuery.data ?? NONE;
  const categories = categoriesQuery.data ?? NONE;
  const tags = tagsQuery.data ?? NONE;
  const loading = devicesQuery.isPending;

  const vaultQueries = [metaQuery, devicesQuery, areasQuery, categoriesQuery, tagsQuery];
  const failed = vaultQueries.find((q) => q.error)?.error;
  const locked = signedOut || (failed instanceof ApiClientError && failed.status === 401);
  // A list that never loaded is the error page. One already on screen that failed to refresh
  // (flaky Wi-Fi, the tab coming back into focus) stays, with a note: closing the page would
  // throw away an open dialog and whatever was typed in it.
  const neverLoaded = vaultQueries.find((q) => q.error && q.data === undefined)?.error;
  const loadError = neverLoaded && !locked ? errorMessage(neverLoaded, 'Could not reach PairBasket.') : null;
  const refreshError = failed && !locked && !loadError ? errorMessage(failed, 'request failed') : null;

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
  // Opened from a link to one device (#device/homeassistant/<id>): its codes, once loaded.
  const [deviceLink, deviceLinkDone] = useDeviceLink();
  // Settings is a page with its own address (#settings, #settings/trash), not a dialog.
  const [settingsView, navigateSettings] = useSettingsRoute();
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const activeDevice = activeDeviceId ? (devices.find((d) => d.id === activeDeviceId) ?? null) : null;
  /** The device in the Edit dialog, and whether it opens adding a code (from the scan switch). */
  const [editing, setEditing] = useState<{ device: Device; addingCode?: boolean } | null>(null);
  const [showBulkEditModal, setShowBulkEditModal] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [notice, setNotice] = useState<ToastMessage | null>(null);
  const dismissNotice = useCallback(() => setNotice(null), [setNotice]);

  const restoreDevices = useRestoreDevices();
  const bulkDeleteDevices = useBulkDeleteDevices();
  const deleteDevice = useDeleteDevice();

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

  const vaultLoaded = metaQuery.isSuccess && devicesQuery.isSuccess;
  if (scanTarget && vaultLoaded) {
    setScanTarget(null);
    const device = devices.find((d) => d.id === scanTarget.deviceId);
    if (device) setEditing({ device, addingCode: true });
    else setNotice({ kind: 'error', message: 'That device no longer exists.' });
  }
  if (deviceLink && vaultLoaded) {
    deviceLinkDone();
    const device = findLinkedDevice(devices, deviceLink);
    // Settings, if it was open, closed when the address changed to the link.
    if (device) {
      setEditing(null);
      setActiveDeviceId(device.id);
    } else setNotice({ kind: 'error', message: missingDeviceMessage(deviceLink) });
  }

  const openAddModal = () => {
    if (httpsTrusted && canSwitchToHttps(httpsPort)) {
      navigateTo(httpsScanUrl(httpsPort));
      return;
    }
    setShowAddModal(true);
  };

  const haConnected = Boolean(settings?.homeAssistant?.url && settings?.homeAssistant?.hasToken);
  const connectedSources = useMemo(() => (haConnected ? [HOME_ASSISTANT_SOURCE] : NONE), [haConnected]);
  const filters = useDeviceFilters({ devices, areas, categories, tags, connectedSources });
  const { criteria, filtered: filteredDevices, areaMap, catMap } = filters;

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
  const openDevice = useCallback((d: Device) => setActiveDeviceId(d.id), []);
  const selection = useSelection({
    visible: filteredDevices,
    order: visibleOrder,
    escapeLeaves: !overlayOpen,
    onOpen: openDevice,
  });
  const selectedDevices = selection.selected;
  if (showMergeModal && selectedDevices.length < 2) setShowMergeModal(false);
  const { exit: exitSelection } = selection;

  // Signed out mid-session (the key was rotated, the session expired): back to the unlock
  // screen, rather than an error on whatever was being done.
  // The vault read so far is dropped too, rather than kept in the page behind the unlock screen.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSignedOut(true);
      setActiveDeviceId(null);
      setEditing(null);
      setShowAddModal(false);
      setShowBulkEditModal(false);
      setShowMergeModal(false);
      setShowFilterSheet(false);
      setFlippingThrough(false);
      setPrintMode(false);
      setNotice(null);
      exitSelection();
      queryClient.clear();
    });
    return () => setUnauthorizedHandler(null);
  }, [queryClient, exitSelection]);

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
      const res = await restoreDevices.mutateAsync(ids);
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
      const res = await bulkDeleteDevices.mutateAsync(ids);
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
      await deleteDevice.mutateAsync(device.id);
      setActiveDeviceId(null);
      setNotice({ kind: 'info', message: `Moved ${deviceTitle(device)} to Trash.`, undoIds: [device.id] });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: `Couldn't delete ${deviceTitle(device)}: ${errorMessage(err, 'request failed')}`,
      });
    }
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
        notifications={
          <NotificationsMenu
            devices={devices}
            areas={areas}
            onOpen={(key, subpage) => {
              selection.exit();
              setPrintMode(false);
              navigateSettings({ section: 'integrations', page: key, subpage });
            }}
          />
        }
        onAdd={openAddModal}
      />

      {settingsView ? (
        <SettingsPage
          theme={preference}
          onThemeChange={setPreference}
          section={settingsView.section}
          page={settingsView.page ?? null}
          subpage={settingsView.subpage ?? null}
          onNavigate={(section, page, subpage, options) =>
            navigateSettings(page ? (subpage ? { section, page, subpage } : { section, page }) : { section }, options)
          }
          onClose={() => navigateSettings(null)}
        />
      ) : printMode ? (
        <PrintSheet devices={filteredDevices} onBack={() => setPrintMode(false)} />
      ) : (
        <main
          className={`no-print flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 space-y-5 ${
            selection.selecting ? 'pb-40 sm:pb-28' : ''
          }`}>
          {refreshError && (
            <Notice tone="warning" className="flex flex-wrap items-center justify-between gap-2">
              <span>Couldn’t refresh from the server ({refreshError}). Showing what was loaded.</span>
              <TextButton onClick={() => void queryClient.refetchQueries({ type: 'active' })}>Try again</TextButton>
            </Notice>
          )}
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
          selectedIds={selectedDevices.map((d) => d.id)}
          onClose={() => setShowBulkEditModal(false)}
          onSaved={() => {
            setShowBulkEditModal(false);
            selection.exit();
          }}
        />
      )}

      {showAddModal && (
        <AddScanModal
          httpsPort={httpsPort}
          onClose={() => setShowAddModal(false)}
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
          onClose={() => setActiveDeviceId(null)}
          onEdit={(dev) => {
            setActiveDeviceId(null);
            setEditing({ device: dev });
          }}
          onDelete={(dev) => void handleDeleteDevice(dev)}
        />
      )}

      {editing && (
        <EditDeviceModal
          device={editing.device}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
          }}
          httpsPort={httpsPort}
          startAddingCode={editing.addingCode ?? false}
        />
      )}

      {showMergeModal && selectedDevices.length >= 2 && (
        <MergeModal
          devices={selectedDevices}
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
          }}
        />
      )}

      {notice && <Toast toast={notice} onDismiss={dismissNotice} onUndo={(ids) => void handleUndoDelete(ids)} />}
    </div>
  );
}
