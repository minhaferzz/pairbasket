import {
  homeAssistantFill,
  HOME_ASSISTANT_SOURCE,
  deviceTitle,
  externalIdFor,
  homeAssistantProtocol,
  matchesWords,
  plural,
  suggestHomeAssistantLinks,
  type Area,
  type Device,
  type HomeAssistantDevice,
  type HomeAssistantSmartStart,
  type ParseResponse,
  type ScriptDevice,
  type ScriptImportResult,
} from '@pairbasket/shared';
import { Check, Download, Ellipsis, Link2, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  MATCH_REASONS,
  deviceDetails,
  deviceItems,
  haDetails,
  haPage,
  homeAssistantItems,
} from '../../../lib/homeAssistantItems.js';
import {
  useFillFromHomeAssistant,
  useIgnoreHomeAssistant,
  useImportDevices,
  useLinkHomeAssistant,
  useUpdateDevice,
} from '../../../lib/mutations.js';
import {
  useAreaList,
  useDeviceList,
  useHomeAssistantDevices,
  useHomeAssistantIgnored,
  useMeta,
  useRefreshHomeAssistantDevices,
} from '../../../lib/queries.js';
import { api } from '../../../lib/api.js';
import { cx } from '../../../lib/cx.js';
import { ActionMenu, type ActionMenuItem } from '../../ActionMenu.js';
import { AddScanModal } from '../../AddScanModal.js';
import { Button, iconButtonClass, TextButton } from '../../Button.js';
import { Checkbox, CheckboxLabel } from '../../Checkbox.js';
import { Chip } from '../../Chip.js';
import { useConfirm } from '../../Confirm.js';
import { TextInput } from '../../Field.js';
import { FindPicker } from '../../FindPicker.js';
import { Notice } from '../../Notice.js';
import { Segmented } from '../../Segmented.js';
import { cardClass, panelClass } from '../../Card.js';
import { HomeAssistantDriftPanel, HomeAssistantFillPanel } from './HomeAssistantFill.js';
import {
  MatchColumns,
  MatchHeader,
  MatchRow,
  MatchTarget,
  RowText,
  StickyFooter,
  TabList,
  sideLabelClass,
} from './MatchRow.js';
import { MatchSummary } from './MatchSummary.js';
import { SmartStartNote } from './SmartStartNote.js';
import type { Banner } from '../useBanner.js';

/** An error's message, for a sentence that ends with it. */
const messageOf = (err: unknown) => (err instanceof Error && err.message) || 'something went wrong.';

type Tab = 'link' | 'missing' | 'linked';

/** Where Hide kept its list in this browser, before Ignore kept it on the server. */
const OLD_HIDDEN_KEY = 'pb.homeAssistant.hidden';
const readOldHidden = (): string[] => {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(OLD_HIDDEN_KEY) ?? '[]');
    return Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id))
      : [];
  } catch {
    return [];
  }
};

/** On a Home Assistant device that has its Z-Wave code (DSK), from Z-Wave JS's SmartStart list. */
const CodeChip = ({ ha }: { ha: HomeAssistantDevice }) =>
  ha.zwaveDsk ? (
    <Chip tone="brand-outline" title="Home Assistant has this device’s Z-Wave code (DSK), from its SmartStart list">
      Z-Wave code
    </Chip>
  ) : null;

/**
 * A Home Assistant device on the right of a MatchRow: its name and details, then why it's
 * suggested, last and quiet, so the name and details read together.
 */
const HaText = ({ ha, reason }: { ha: HomeAssistantDevice; reason?: string | null }) => (
  <span className="block min-w-0">
    <RowText name={ha.name} chips={<CodeChip ha={ha} />} details={haDetails(ha)} />
    {reason && (
      <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-brand-600 dark:text-brand-400">
        <Check aria-hidden="true" className="size-3 shrink-0" />
        {reason}
      </span>
    )}
  </span>
);

/**
 * A Home Assistant device with a Z-Wave code, as the import takes it: its code, name, area, maker,
 * model and serial number, and its id as Home Assistant's, so the device it becomes is linked.
 */
const toScriptDevice = (ha: HomeAssistantDevice): ScriptDevice => ({
  id: ha.id,
  codes: [{ payload: ha.zwaveDsk!, protocol: 'zwave' }],
  name: ha.name || null,
  area: ha.area,
  manufacturer: ha.manufacturer,
  model: ha.model,
  serialNumber: ha.serialNumber,
});

/** Who couldn't be imported, and why: "Porch light (its code is on another device)". */
const notImported = (result: ScriptImportResult) =>
  result.entries
    .filter((e) => e.outcome === 'check' || e.outcome === 'invalid' || e.outcome === 'repeat')
    .map((e) => `${e.name || 'Unnamed device'}${e.reason ? ` (${e.reason.replace(/\.$/, '')})` : ''}`);

/** What an import did, in a sentence or two for the banner. */
function importedMessage(result: ScriptImportResult): string {
  const { counts, areasCreated } = result;
  const skipped = notImported(result);
  return [
    counts.new && `Imported ${plural(counts.new, 'device')} with ${counts.new === 1 ? 'its' : 'their'} Z-Wave code.`,
    areasCreated && `Added ${plural(areasCreated, 'area')}.`,
    counts.saved && `Linked ${plural(counts.saved, 'device')} whose Z-Wave code was already saved.`,
    counts.inTrash &&
      `${plural(counts.inTrash, 'device has', 'devices have')} ${counts.inTrash === 1 ? 'its' : 'their'} code in Trash: restore ${counts.inTrash === 1 ? 'it' : 'them'} from there.`,
    skipped.length && `Not imported: ${skipped.join(', ')}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** What importing Z-Wave SmartStart devices will do, from the import's dry run. */
function ImportPreview({ preview }: { preview: ScriptImportResult }) {
  const { counts, areasCreated } = preview;
  const skipped = notImported(preview);
  const lines = [
    counts.new > 0 &&
      `Add ${plural(counts.new, 'new device')}, with ${counts.new === 1 ? 'its' : 'their'} Z-Wave code, name, maker, model and area. What’s still missing, such as a category, shows under Incomplete.`,
    areasCreated > 0 && `Create ${plural(areasCreated, 'area')} PairBasket doesn’t have yet.`,
    counts.saved > 0 &&
      `Link ${plural(counts.saved, 'device')} here whose Z-Wave code is already saved, instead of adding ${counts.saved === 1 ? 'it' : 'them'} again.`,
    counts.inTrash > 0 &&
      `Leave ${plural(counts.inTrash, 'device')} whose code is on a device in Trash: restore ${counts.inTrash === 1 ? 'it' : 'them'} from Trash first.`,
    skipped.length > 0 && `Skip ${skipped.join(', ')}.`,
  ].filter((line): line is string => Boolean(line));
  return (
    <ul className="list-disc space-y-1 pl-4">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * A Home Assistant device no device here is linked to (for manual discovery or the Ignored list):
 * its name and details, plus Add, Link, and a ⋯ menu (or Stop ignoring when ignored).
 */
function MissingRow({
  ha,
  haUrl,
  ignored,
  busy,
  onAdd,
  onLink,
  onIgnore,
}: {
  ha: HomeAssistantDevice;
  haUrl: string;
  ignored: boolean;
  busy: boolean;
  onAdd: () => void;
  onLink: () => void;
  onIgnore: (on: boolean) => void;
}) {
  const name = ha.name || 'Unnamed device';
  const open: ActionMenuItem = {
    key: 'open',
    label: 'Open in Home Assistant',
    href: haPage(haUrl, ha.id),
    external: true,
  };
  const items: ActionMenuItem[] = ignored
    ? [
        {
          key: 'add',
          label: 'Add to PairBasket',
          description: 'A new device, filled in from this one',
          onSelect: onAdd,
        },
        { key: 'link', label: 'Link to a device here', description: 'One already in PairBasket', onSelect: onLink },
        open,
      ]
    : [
        open,
        {
          key: 'ignore',
          label: 'Ignore',
          description: 'Not suggested or counted; listed under Show ignored',
          onSelect: () => onIgnore(true),
          separated: true,
        },
      ];
  return (
    <li className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-subtle/50 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-4">
      <span className="min-w-0 flex-1">
        <RowText name={ha.name} chips={<CodeChip ha={ha} />} details={haDetails(ha)} wrap />
      </span>
      <span className="flex items-center gap-3 @lg:shrink-0">
        {ignored ? (
          <Button size="sm" disabled={busy} onClick={() => onIgnore(false)} aria-label={`Stop ignoring ${name}`}>
            <Undo2 aria-hidden="true" className="size-3.5" />
            Stop ignoring
          </Button>
        ) : (
          <>
            <Button size="sm" variant="brand-soft" onClick={onAdd} aria-label={`Add ${name} to PairBasket`}>
              <Plus aria-hidden="true" className="size-3.5" />
              Add
            </Button>
            <TextButton tone="muted" onClick={onLink} aria-label={`Link ${name} to a device here`}>
              <Link2 aria-hidden="true" className="size-3.5" />
              Link
            </TextButton>
          </>
        )}
        <span className="ml-auto @lg:ml-0">
          <ActionMenu
            label={`More for ${name}`}
            icon={<Ellipsis aria-hidden="true" className="size-4" />}
            iconOnly
            align="right"
            items={items}
            buttonClassName={iconButtonClass({ size: 'sm' })}
          />
        </span>
      </span>
    </li>
  );
}

/**
 * The unified Match & sync workspace under Settings › Integrations › Home Assistant (#.../sync):
 * 3 self-contained tabs (Link, Not in PairBasket, Linked) with zero cross-tab batching and
 * integrated Fill blanks inside Linked.
 */
export function HomeAssistantMatch({ banner, onDone }: { banner: Banner; onDone: () => void }) {
  const devices = useDeviceList();
  const areas = useAreaList();
  const query = useHomeAssistantDevices();
  const refreshHa = useRefreshHomeAssistantDevices();
  const autoRefreshed = useRef(false);
  const [refreshEpoch, setRefreshEpoch] = useState(0);

  // Pull live data once when opening Match & sync if the server's cached snapshot is > 1 min old.
  useEffect(() => {
    if (autoRefreshed.current || !query.data?.fetchedAt) return;
    autoRefreshed.current = true;
    const ageMs = Date.now() - Date.parse(query.data.fetchedAt);
    if (Number.isFinite(ageMs) && ageMs > 60_000) {
      void refreshHa.mutateAsync().catch(() => undefined);
    }
  }, [query.data?.fetchedAt, refreshHa]);

  const busy = query.isFetching || refreshHa.isPending;
  const refresh = (
    <TextButton
      tone="muted"
      title="Read Home Assistant’s devices again"
      disabled={busy}
      onClick={() =>
        void banner.runAction('Home Assistant’s devices couldn’t be read', async () => {
          await refreshHa.mutateAsync();
          setRefreshEpoch((n) => n + 1);
        })
      }>
      <RefreshCw aria-hidden="true" className={cx('size-3.5', busy && 'animate-spin')} />
      {busy ? 'Refreshing…' : 'Refresh'}
    </TextButton>
  );

  if (query.isPending) {
    return (
      <section className={cx(cardClass, 'p-4')}>
        <p className="text-muted">Reading Home Assistant’s devices…</p>
      </section>
    );
  }
  if (query.error) {
    return (
      <section className={cx(cardClass, 'p-4 space-y-3')}>
        <Notice>{query.error.message || 'Home Assistant’s devices couldn’t be read.'}</Notice>
        <div className="flex gap-2">
          <Button onClick={() => void query.refetch()}>Try again</Button>
          <Button onClick={onDone}>Back</Button>
        </div>
      </section>
    );
  }
  return (
    <MatchList
      // Worked out again on explicit Refresh, not on background auto-refresh or after each link.
      key={refreshEpoch}
      refresh={refresh}
      banner={banner}
      devices={devices}
      areas={areas}
      haUrl={query.data.url}
      haDevices={query.data.devices}
      smartStart={query.data.smartStart}
      fetchedAt={query.data.fetchedAt}
    />
  );
}

interface MatchListProps {
  refresh: ReactNode;
  banner: Banner;
  devices: Device[];
  areas: Area[];
  haUrl: string;
  haDevices: HomeAssistantDevice[];
  smartStart: HomeAssistantSmartStart | undefined;
  fetchedAt?: string;
}

/** What the picker is open for. */
type Picking =
  { for: 'device'; device: Device; change: boolean } | { for: 'homeAssistant'; ha: HomeAssistantDevice } | null;

function MatchList({ refresh, banner, devices, areas, haUrl, haDevices, smartStart, fetchedAt }: MatchListProps) {
  const link = useLinkHomeAssistant();
  const fillBlanksNow = useFillFromHomeAssistant();
  const importNow = useImportDevices();
  const confirm = useConfirm();
  // Fill blanks as devices are linked: only empty fields, so it's on unless turned off.
  const [fillBlanks, setFillBlanks] = useState(true);
  const update = useUpdateDevice();
  const meta = useMeta().data;
  const httpsPort = meta?.httpsEnabled ? meta.publicHttpsPort : null;

  const areaNames = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const areaNameOf = (device: Device) => (device.areaId ? (areaNames.get(device.areaId) ?? null) : null);
  const haById = useMemo(() => new Map(haDevices.map((ha) => [ha.id, ha])), [haDevices]);

  const ignored = useHomeAssistantIgnored();
  const ignore = useIgnoreHomeAssistant();
  const [suggestions] = useState(() =>
    suggestHomeAssistantLinks(
      devices,
      haDevices.filter((ha) => !ignored.has(ha.id)),
      areaNames
    )
  );
  const [choices, setChoices] = useState<ReadonlyMap<string, string>>(
    () => new Map([...suggestions].map(([deviceId, s]) => [deviceId, s.haDeviceId]))
  );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(suggestions.keys()));
  const [picking, setPicking] = useState<Picking>(null);
  const [adding, setAdding] = useState<HomeAssistantDevice | null>(null);
  const [addingCode, setAddingCode] = useState<ParseResponse | null>(null);
  const addReq = useRef(0);
  // Importable Z-Wave SmartStart devices start ticked unless explicitly unticked.
  const [untickedImport, setUntickedImport] = useState<ReadonlySet<string>>(new Set());
  const [importingBusy, setImportingBusy] = useState(false);
  const [showIgnored, setShowIgnored] = useState(false);
  const [withoutCodes, setWithoutCodes] = useState(false);
  const [search, setSearch] = useState('');
  const [linkedSearch, setLinkedSearch] = useState('');

  const haIdOf = (d: Device) => externalIdFor(d, HOME_ASSISTANT_SOURCE);
  const isHa = (d: Device) => haIdOf(d) !== null;
  const linked = devices.filter((d) => isHa(d) && haById.has(haIdOf(d)!));
  const linkedShown = linked.filter((d) => {
    const ha = haById.get(haIdOf(d)!)!;
    return matchesWords(
      linkedSearch,
      deviceTitle(d),
      areaNameOf(d),
      d.manufacturer,
      d.model,
      ha.name,
      ha.area,
      ha.manufacturer,
      ha.model,
      ha.integration
    );
  });
  // Linked to a Home Assistant device that isn't there anymore: to repair.
  const gone = devices.filter((d) => isHa(d) && !haById.has(haIdOf(d)!));
  const unlinked = devices.filter((d) => !isHa(d));
  const suggested = unlinked.filter((d) => suggestions.has(d.id));
  const manual = unlinked.filter((d) => !suggestions.has(d.id));
  const toLink = [...gone, ...suggested, ...manual];

  const byId = new Map(devices.map((d) => [d.id, d]));
  const linkedTo = new Map(linked.map((d) => [haIdOf(d)!, d]));
  const chosenFor = new Map<string, Device>();
  for (const d of toLink) {
    const haId = choices.get(d.id);
    if (haId) chosenFor.set(haId, d);
  }

  /** Why each Home Assistant device can't be picked for this device. */
  const takenFor = (deviceId: string) => {
    const taken = new Map<string, string>();
    for (const [haId, d] of linkedTo) if (d.id !== deviceId) taken.set(haId, `Linked to ${deviceTitle(d)}`);
    for (const [haId, d] of chosenFor) if (d.id !== deviceId) taken.set(haId, `Chosen for ${deviceTitle(d)}`);
    return taken;
  };
  /** Devices here that can't be picked for a Home Assistant device: those linked to one already. */
  const linkedDevices = new Map(linked.map((d) => [d.id, `Linked to ${haById.get(haIdOf(d)!)!.name}`]));

  const missingAll = haDevices.filter((ha) => !linkedTo.has(ha.id) && !chosenFor.has(ha.id));
  const missingOfKind = missingAll.filter((ha) => withoutCodes || homeAssistantProtocol(ha.integration) !== null);
  const ignoredOfKind = missingOfKind.filter((ha) => ignored.has(ha.id));
  const missingToDo = missingOfKind.filter((ha) => !ignored.has(ha.id));
  const missingShown = (showIgnored ? ignoredOfKind : missingToDo).filter((ha) =>
    matchesWords(search, ha.name, ha.area, ha.manufacturer, ha.model, ha.integration)
  );

  // Devices with a Z-Wave SmartStart DSK can be imported in one click in their own block.
  const importable = missingToDo.filter((ha) => ha.zwaveDsk);
  const isImportSelected = (ha: HomeAssistantDevice) => !untickedImport.has(ha.id);
  const importing = importable.filter(isImportSelected);
  const tickImport = (ids: string[], on: boolean) =>
    setUntickedImport((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  const manualShown = missingShown.filter((ha) => showIgnored || !ha.zwaveDsk);
  const pendingSmartStart = haDevices.filter((ha) => ha.zwaveDsk && !linkedTo.has(ha.id) && !ignored.has(ha.id)).length;

  const [tab, setTab] = useState<Tab>(() => (toLink.length ? 'link' : importable.length ? 'missing' : 'linked'));
  const picked = toLink.filter((d) => ticked.has(d.id) && choices.get(d.id));

  const choose = (deviceId: string, haDeviceId: string) => {
    setChoices((prev) => new Map(prev).set(deviceId, haDeviceId));
    setTicked((prev) => new Set(prev).add(deviceId));
  };
  const unchoose = (deviceId: string) => {
    setChoices((prev) => {
      const next = new Map(prev);
      next.delete(deviceId);
      return next;
    });
    tick([deviceId], false);
  };
  const tick = (deviceIds: string[], on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      for (const id of deviceIds) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const clearSelections = (deviceIds: readonly string[]) => {
    if (!deviceIds.length) return;
    setChoices((prev) => {
      const next = new Map(prev);
      for (const id of deviceIds) next.delete(id);
      return next;
    });
    tick([...deviceIds], false);
  };
  const isSelected = (device: Device) => ticked.has(device.id) && Boolean(choices.get(device.id));
  const setIgnored = (ha: HomeAssistantDevice, on: boolean) =>
    banner.runAction(on ? 'It couldn’t be ignored' : 'It couldn’t be taken back', async () => {
      await ignore.mutateAsync(on ? { add: [ha.id] } : { remove: [ha.id] });
      if (on) {
        banner.setMessage(`Ignored ${ha.name || 'device'}.`, {
          label: 'Undo',
          onAction: () => void setIgnored(ha, false),
        });
      } else {
        banner.setMessage(`Restored ${ha.name || 'device'}.`);
      }
    });

  // Devices hidden in this browser before the list was kept on the server: moved there, once.
  useEffect(() => {
    const old = readOldHidden();
    if (!old.length) return;
    ignore.mutate({ add: old }, { onSuccess: () => localStorage.removeItem(OLD_HIDDEN_KEY) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * With Fill blanks ticked, fills the empty manufacturer, model, serial number and area of
   * devices just linked from their Home Assistant devices.
   */
  const fillLinked = async (pairs: { deviceId: string; haDeviceId: string }[]): Promise<string> => {
    if (!fillBlanks) return '';
    const newAreas = new Set<string>();
    const fills = [];
    for (const { deviceId, haDeviceId } of pairs) {
      const device = byId.get(deviceId);
      const ha = haById.get(haDeviceId);
      if (!device || !ha) continue;
      const fill = homeAssistantFill(device, ha, areas);
      if (fill.newArea) newAreas.add(fill.newArea);
      if (fill.items.length) fills.push({ id: deviceId, changes: fill.changes });
    }
    const filled = fills.length ? await fillBlanksNow.mutateAsync(fills) : 0;
    return (
      (filled ? ` Filled in blanks on ${plural(filled, 'device')} from Home Assistant.` : '') +
      (newAreas.size
        ? ` ${[...newAreas].join(', ')} ${newAreas.size === 1 ? 'isn’t an area' : 'aren’t areas'} in PairBasket yet: open Linked to add ${newAreas.size === 1 ? 'it' : 'them'} with Fill empty fields.`
        : '')
    );
  };
  const linkedPairs = (result: Awaited<ReturnType<typeof link.mutateAsync>>) =>
    result.results.filter((r) => r.outcome === 'linked');

  /** Scoped to the Link tab only: links selected PairBasket devices to their chosen HA devices. */
  const runLink = () =>
    banner.runAction('The devices couldn’t be linked', async () => {
      if (!picked.length) return;
      const result = await link.mutateAsync(picked.map((d) => ({ deviceId: d.id, haDeviceId: choices.get(d.id)! })));
      const pairs = linkedPairs(result);
      clearSelections(pairs.map((r) => r.deviceId));
      const notLinked = result.results.length - result.linked;
      const message =
        `Linked ${plural(result.linked, 'device')} to Home Assistant.` +
        (notLinked
          ? ` ${plural(notLinked, 'device wasn’t', 'devices weren’t')} linked: another device has its Home Assistant device, or it was deleted.`
          : '');
      banner.setMessage(message);
      if (result.linked === toLink.length) setTab('linked');
      const more = await fillLinked(pairs);
      if (more) banner.setMessage(message + more);
    });

  /** Scoped to the Not in PairBasket SmartStart block: dry-run preview then bulk import. */
  const runImport = () =>
    banner.runAction('The devices couldn’t be imported', async () => {
      if (importingBusy) return;
      const items = importing.map(toScriptDevice);
      if (!items.length) return;
      setImportingBusy(true);
      try {
        const preview = await api.importDevices(items, {
          dryRun: true,
          strategy: 'skip',
          source: HOME_ASSISTANT_SOURCE,
        });
        const go = await confirm({
          title: `Import ${plural(items.length, 'device')}?`,
          message: <ImportPreview preview={preview} />,
          confirmLabel: 'Import',
        });
        if (!go) return;
        const result = await importNow.mutateAsync({
          devices: items,
          strategy: 'skip',
          source: HOME_ASSISTANT_SOURCE,
        });
        setUntickedImport(new Set());
        banner.setMessage(importedMessage(result));
      } finally {
        setImportingBusy(false);
      }
    });

  /** Links one device straight away (used from Change on Linked and Link on Not in PairBasket). */
  const linkNow = (device: Device, ha: HomeAssistantDevice) =>
    banner.runAction('The device couldn’t be linked', async () => {
      const result = await link.mutateAsync([{ deviceId: device.id, haDeviceId: ha.id }]);
      if (!result.linked) throw new Error('Another device is already linked to that Home Assistant device.');
      clearSelections([device.id]);
      const linkedMessage = `${deviceTitle(device)} is linked to Home Assistant’s ${ha.name || 'device'}.`;
      banner.setMessage(linkedMessage);
      if (tab !== 'missing' && toLink.length === 1 && toLink[0]!.id === device.id) setTab('linked');
      const more = await fillLinked(linkedPairs(result));
      if (more) banner.setMessage(linkedMessage + more);
    });

  const forget = (device: Device) =>
    banner.runAction('The link couldn’t be forgotten', async () => {
      const prevHaId = haIdOf(device);
      await update.mutateAsync({ id: device.id, changes: { external: [{ source: HOME_ASSISTANT_SOURCE, id: null }] } });
      clearSelections([device.id]);
      banner.setMessage(
        `${deviceTitle(device)} isn’t linked to Home Assistant anymore.`,
        prevHaId
          ? {
              label: 'Undo',
              onAction: () =>
                banner.runAction('The link couldn’t be restored', async () => {
                  const res = await link.mutateAsync([{ deviceId: device.id, haDeviceId: prevHaId }]);
                  if (!res.linked) throw new Error('Another device is already linked to that Home Assistant device.');
                  banner.setMessage(`Restored link for ${deviceTitle(device)}.`);
                }),
            }
          : undefined
      );
    });

  const pickRow = (device: Device) => {
    const choice = choices.get(device.id) ?? '';
    const suggestion = suggestions.get(device.id);
    const reason = suggestion && suggestion.haDeviceId === choice ? MATCH_REASONS[suggestion.reason] : null;
    const chosen = choice ? haById.get(choice) : undefined;
    const title = deviceTitle(device);
    const selected = isSelected(device);
    return (
      <MatchRow
        key={device.id}
        skipped={Boolean(chosen) && !selected}
        check={
          <Checkbox
            checked={selected}
            disabled={!choice}
            aria-label={`Select ${title}`}
            onChange={(e) => tick([device.id], e.target.checked)}
          />
        }
        here={
          <RowText
            name={title}
            details={deviceDetails(device, areaNameOf(device))}
            chips={<>{isHa(device) && <Chip tone="amber">Its Home Assistant device is gone</Chip>}</>}
          />
        }
        there={
          <MatchTarget
            aria-label={`Home Assistant device for ${title}`}
            placeholder="Choose its Home Assistant device…"
            onClick={() => setPicking({ for: 'device', device, change: false })}>
            {chosen ? <HaText ha={chosen} reason={reason} /> : null}
          </MatchTarget>
        }
      />
    );
  };

  /** Renders one non-empty group inside the Link tab as its own bordered card. */
  const linkGroupCard = ({
    key,
    title,
    subtitle,
    rows,
    checkLabel,
    alwaysShowCheck = false,
    tone,
  }: {
    key: string;
    title: string;
    subtitle: string;
    rows: Device[];
    checkLabel: string;
    alwaysShowCheck?: boolean;
    tone?: 'warning';
  }) => {
    if (rows.length === 0) return null;
    const selectable = rows.filter((d) => choices.get(d.id));
    const selectedCount = rows.filter(isSelected).length;
    const checked = selectedCount === 0 ? false : selectedCount === selectable.length ? true : 'mixed';
    const showCheck = alwaysShowCheck || selectable.length > 0;
    return (
      <div key={key} className={cx(panelClass, 'overflow-hidden')}>
        <div className="flex items-start gap-3 border-b border-line bg-subtle px-4 py-3">
          {showCheck && (
            <Checkbox
              className="mt-0.5"
              aria-label={checkLabel}
              checked={checked}
              disabled={selectable.length === 0}
              onChange={(e) =>
                tick(
                  (e.target.checked ? selectable : rows).map((d) => d.id),
                  e.target.checked
                )
              }
            />
          )}
          <div className="min-w-0 flex-1">
            <p
              className={cx(
                'text-sm font-semibold',
                tone === 'warning' ? 'text-amber-700 dark:text-amber-400' : 'text-control'
              )}>
              {title}
            </p>
            <p className="text-muted">{subtitle}</p>
          </div>
        </div>
        <ul className="@container divide-y divide-line">
          <MatchColumns />
          {rows.map(pickRow)}
        </ul>
      </div>
    );
  };

  /** Opens Add for a Home Assistant device, with its Z-Wave code filled in when Home Assistant has it. */
  const startAdding = async (ha: HomeAssistantDevice) => {
    const token = ++addReq.current;
    let code: ParseResponse | null = null;
    if (ha.zwaveDsk) {
      code = await api.parsePayload(ha.zwaveDsk, 'zwave').catch(() => null);
      if (token !== addReq.current) return;
      if (code?.duplicateDeviceId) code = null;
    }
    setAddingCode(code);
    setAdding(ha);
  };

  const linkGroups = [
    linkGroupCard({
      key: 'gone',
      title: `Needs repair · Home Assistant device gone (${gone.length})`,
      subtitle: 'Choose a replacement Home Assistant device for each.',
      rows: gone,
      checkLabel: 'Select all needing repair',
      tone: 'warning',
    }),
    linkGroupCard({
      key: 'suggested',
      title: `Suggested matches (${suggested.length})`,
      subtitle: 'Pre-selected from matching codes, serials, models, or areas. Click any match to change it.',
      rows: suggested,
      checkLabel: 'Select all',
      alwaysShowCheck: true,
    }),
    linkGroupCard({
      key: 'manual',
      title: `Pick manually (${manual.length})`,
      subtitle: 'Choose the matching Home Assistant device for any you want to link.',
      rows: manual,
      checkLabel: 'Select all manual matches',
    }),
  ].filter(Boolean);

  const tabs = [
    { value: 'link', label: 'Link', count: toLink.length },
    { value: 'missing', label: 'Not in PairBasket', count: missingToDo.length },
    { value: 'linked', label: 'Linked', count: linked.length },
  ] as const;
  const tabName = { link: 'Link', missing: 'Not in PairBasket', linked: 'Linked' }[tab];

  return (
    <div className="space-y-4">
      <section className={cx(cardClass, 'p-4 space-y-2.5')}>
        <MatchSummary
          devices={devices.length}
          linked={linked.length}
          haDevices={haDevices.length}
          haWithCodes={
            haDevices.filter((ha) => homeAssistantProtocol(ha.integration) !== null && !ignored.has(ha.id)).length
          }
          ignored={haDevices.filter((ha) => ignored.has(ha.id)).length}
          pendingZwaveCodes={pendingSmartStart}
          fetchedAt={fetchedAt}
          action={refresh}
        />
        <SmartStartNote smartStart={smartStart} />
        {gone.length > 0 && (
          <Notice tone="warning">
            {plural(gone.length, 'device is', 'devices are')} linked to a Home Assistant device that isn’t there
            anymore. Pick {gone.length === 1 ? 'its' : 'their'} replacement under Needs repair.
          </Notice>
        )}
      </section>

      <section aria-label="Devices to match" className={cx(cardClass, 'space-y-3 px-4 pb-3')}>
        <Segmented
          label="Devices to match"
          kind="tabs"
          options={tabs}
          value={tab}
          onChange={setTab}
          look="underline"
          className="-mx-4"
        />

        <div role="tabpanel" aria-label={tabName} className="space-y-3">
          {tab === 'link' &&
            (toLink.length === 0 ? (
              <p className="px-1 py-3 text-muted">Every device here is linked to Home Assistant.</p>
            ) : (
              <div className="space-y-4">{linkGroups}</div>
            ))}

          {tab === 'missing' && (
            <div className="space-y-4">
              {!showIgnored && importable.length > 0 && (
                <div className={panelClass}>
                  <div className="flex flex-col gap-3 rounded-t-xl border-b border-line bg-subtle px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <Checkbox
                        className="mt-0.5"
                        aria-label={`Select all with a Z-Wave code (${importable.length})`}
                        checked={
                          importing.length === 0 ? false : importing.length === importable.length ? true : 'mixed'
                        }
                        onChange={(e) =>
                          tickImport(
                            importable.map((ha) => ha.id),
                            e.target.checked
                          )
                        }
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-control">
                          Ready to import · Z-Wave SmartStart ({importable.length})
                        </p>
                        <p className="text-muted">
                          Home Assistant already has their Z-Wave codes (DSK) — no scanning needed.
                        </p>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={importing.length === 0 || importNow.isPending || importingBusy}
                      onClick={() => void runImport()}>
                      <Download aria-hidden="true" className="size-3.5" />
                      {importNow.isPending
                        ? 'Importing…'
                        : importing.length
                          ? `Import ${plural(importing.length, 'device')}`
                          : 'Import'}
                    </Button>
                  </div>
                  <ul className="@container divide-y divide-line">
                    {importable.map((ha) => {
                      const name = ha.name || 'Unnamed device';
                      return (
                        <li
                          key={ha.id}
                          className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-subtle/50">
                          <Checkbox
                            checked={isImportSelected(ha)}
                            aria-label={`Import ${name}`}
                            onChange={(e) => tickImport([ha.id], e.target.checked)}
                          />
                          <span className="min-w-0 flex-1">
                            <RowText name={ha.name} details={haDetails(ha)} wrap />
                          </span>
                          <span className="flex shrink-0 items-center gap-3">
                            <TextButton
                              tone="muted"
                              onClick={() => setPicking({ for: 'homeAssistant', ha })}
                              aria-label={`Link ${name} to a device here`}>
                              <Link2 aria-hidden="true" className="size-3.5" />
                              Link
                            </TextButton>
                            <ActionMenu
                              label={`More for ${name}`}
                              icon={<Ellipsis aria-hidden="true" className="size-4" />}
                              iconOnly
                              align="right"
                              buttonClassName={iconButtonClass({ size: 'sm' })}
                              items={[
                                {
                                  key: 'add',
                                  label: 'Add to PairBasket',
                                  description: 'Open form with this Z-Wave code',
                                  onSelect: () => void startAdding(ha),
                                },
                                {
                                  key: 'open',
                                  label: 'Open in Home Assistant',
                                  href: haPage(haUrl, ha.id),
                                  external: true,
                                },
                                {
                                  key: 'ignore',
                                  label: 'Ignore',
                                  description: 'Not suggested or counted; listed under Show ignored',
                                  onSelect: () => void setIgnored(ha, true),
                                  separated: true,
                                },
                              ]}
                            />
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={sideLabelClass}>
                    {showIgnored ? 'Ignored Home Assistant devices' : 'Add or link manually'}
                  </span>
                  {(ignoredOfKind.length > 0 || showIgnored) && (
                    <TextButton tone="muted" onClick={() => setShowIgnored((s) => !s)}>
                      {showIgnored ? 'Back to the list' : `Show ignored (${ignoredOfKind.length})`}
                    </TextButton>
                  )}
                </div>

                {showIgnored && (
                  <p className="text-muted">
                    Ignored devices aren’t suggested or counted. Stop ignoring one to bring it back.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="w-full sm:w-64">
                    <TextInput
                      type="search"
                      size="sm"
                      aria-label="Search Home Assistant’s devices"
                      placeholder="Search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                  <CheckboxLabel
                    checked={withoutCodes}
                    onChange={setWithoutCodes}
                    title="Also devices that can’t have pairing codes, such as Hue lights or Chromecasts">
                    Any protocol
                  </CheckboxLabel>
                </div>

                <TabList
                  empty={
                    search
                      ? 'Nothing matches.'
                      : showIgnored
                        ? 'Nothing is ignored.'
                        : importable.length > 0
                          ? 'All remaining devices have a Z-Wave code above, or tick Any protocol for devices without codes.'
                          : 'Every device in Home Assistant is linked or ignored.'
                  }>
                  {manualShown.map((ha) => (
                    <MissingRow
                      key={ha.id}
                      ha={ha}
                      haUrl={haUrl}
                      ignored={ignored.has(ha.id)}
                      busy={ignore.isPending}
                      onAdd={() => void startAdding(ha)}
                      onLink={() => setPicking({ for: 'homeAssistant', ha })}
                      onIgnore={(on) => void setIgnored(ha, on)}
                    />
                  ))}
                </TabList>
              </div>
            </div>
          )}

          {tab === 'linked' && (
            <div className="space-y-3">
              <HomeAssistantFillPanel banner={banner} devices={devices} areas={areas} haDevices={haDevices} />
              <HomeAssistantDriftPanel banner={banner} devices={devices} areas={areas} haDevices={haDevices} />
              {linked.length > 0 && (
                <div className="w-full sm:w-64">
                  <TextInput
                    type="search"
                    size="sm"
                    aria-label="Search linked devices"
                    placeholder="Search linked devices"
                    value={linkedSearch}
                    onChange={(e) => setLinkedSearch(e.target.value)}
                  />
                </div>
              )}
              <TabList
                header={linkedShown.length > 0 ? <MatchHeader hasEnd /> : undefined}
                empty={linkedSearch ? 'Nothing matches.' : 'No devices are linked yet.'}>
                {linkedShown.map((device) => {
                  const ha = haById.get(haIdOf(device)!)!;
                  const title = deviceTitle(device);
                  return (
                    <MatchRow
                      key={device.id}
                      here={<RowText name={title} details={deviceDetails(device, areaNameOf(device))} />}
                      there={
                        <MatchTarget
                          aria-label={`Home Assistant device for ${title}`}
                          placeholder="Choose its Home Assistant device…"
                          onClick={() => setPicking({ for: 'device', device, change: true })}>
                          <HaText ha={ha} />
                        </MatchTarget>
                      }
                      end={
                        <ActionMenu
                          label={`More for ${title}`}
                          icon={<Ellipsis aria-hidden="true" className="size-4" />}
                          iconOnly
                          align="right"
                          buttonClassName={iconButtonClass({ size: 'sm' })}
                          items={[
                            {
                              key: 'open',
                              label: 'Open in Home Assistant',
                              href: haPage(haUrl, ha.id),
                              external: true,
                            },
                            {
                              key: 'change',
                              label: 'Change link',
                              description: 'Pick a different Home Assistant device',
                              onSelect: () => setPicking({ for: 'device', device, change: true }),
                            },
                            {
                              key: 'forget',
                              label: 'Forget link',
                              description: 'Unlink without deleting either device',
                              separated: true,
                              onSelect: () => void forget(device),
                            },
                          ]}
                        />
                      }
                    />
                  );
                })}
              </TabList>
            </div>
          )}
        </div>

        {/* Scoped strictly to the Link tab: never mixes with SmartStart imports or Linked. */}
        {tab === 'link' && toLink.length > 0 && (
          <StickyFooter>
            <Button
              variant="primary"
              className="col-span-2 row-start-2 sm:col-span-1"
              disabled={picked.length === 0 || link.isPending || fillBlanksNow.isPending}
              onClick={() => void runLink()}>
              <Link2 aria-hidden="true" className="size-3.5" />
              {link.isPending ? 'Linking…' : picked.length ? `Link ${plural(picked.length, 'device')}` : 'Link'}
            </Button>
            <CheckboxLabel
              className="col-start-1 row-start-1"
              checked={fillBlanks}
              onChange={setFillBlanks}
              title="As each device is linked, fill its empty manufacturer, model, serial number and area from its Home Assistant device. Fields with a value aren’t changed.">
              Fill empty fields
            </CheckboxLabel>
            <span
              className="col-span-2 col-start-1 row-start-1 justify-self-end text-right text-muted sm:ml-auto"
              aria-live="polite">
              {picked.length > 0 ? (
                <>
                  <span className="font-semibold text-control">{picked.length}</span> selected ·{' '}
                  <TextButton onClick={() => setTicked(new Set())}>Clear</TextButton>
                </>
              ) : (
                <span className="hidden sm:inline">Select matches to link them together.</span>
              )}
            </span>
          </StickyFooter>
        )}
      </section>

      {picking?.for === 'device' &&
        (() => {
          const device = byId.get(picking.device.id) ?? picking.device;
          const areaName = areaNameOf(device);
          return (
            <FindPicker
              title="Choose its Home Assistant device"
              subject={{ name: deviceTitle(device), details: deviceDetails(device, areaName) }}
              items={homeAssistantItems(device, haDevices, areaName, takenFor(device.id), ignored)}
              value={picking.change ? haIdOf(device) : (choices.get(device.id) ?? null)}
              defaultArea={areaName}
              kindFilter
              onPick={(haId) => {
                setPicking(null);
                if (picking.change) {
                  const ha = haById.get(haId);
                  if (ha) void linkNow(device, ha);
                } else choose(device.id, haId);
              }}
              onClear={
                picking.change
                  ? undefined
                  : () => {
                      setPicking(null);
                      unchoose(device.id);
                    }
              }
              onClose={() => setPicking(null)}
            />
          );
        })()}
      {picking?.for === 'homeAssistant' && (
        <FindPicker
          title="Choose the device here"
          subject={{ name: picking.ha.name || 'Unnamed device', details: haDetails(picking.ha) }}
          items={deviceItems(picking.ha, devices, areaNames, linkedDevices)}
          value={null}
          defaultArea={picking.ha.area}
          onPick={(deviceId) => {
            const ha = picking.ha;
            setPicking(null);
            const target = byId.get(deviceId);
            if (target) void linkNow(target, ha);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {adding && (
        <AddScanModal
          key={adding.id}
          httpsPort={httpsPort}
          onClose={() => {
            addReq.current += 1;
            setAdding(null);
            setAddingCode(null);
          }}
          prefill={{
            code: addingCode,
            name: adding.name,
            manufacturer: adding.manufacturer,
            model: adding.model,
            areaId: areas.find((a) => adding.area && a.name.toLowerCase() === adding.area.toLowerCase())?.id ?? null,
          }}
          note={`Linked to Home Assistant’s ${adding.name || 'device'} when you save it.`}
          onCreated={async (device) => {
            const result = await link
              .mutateAsync([{ deviceId: device.id, haDeviceId: adding.id }])
              .catch((err: unknown) => {
                banner.setMessage(`Added ${deviceTitle(device)}. It couldn’t be linked: ${messageOf(err)}`);
                return null;
              });
            if (!result) return;
            if (!result.linked) {
              banner.setMessage(
                `Added ${deviceTitle(device)}. It couldn’t be linked: another device has that Home Assistant device.`
              );
              return;
            }
            const fill = homeAssistantFill(device, adding, areas);
            if (fillBlanks && fill.items.length) {
              const filled = await fillBlanksNow
                .mutateAsync([{ id: device.id, changes: fill.changes }])
                .then(() => true)
                .catch((err: unknown) => {
                  banner.setMessage(
                    `Added ${deviceTitle(device)}, linked to Home Assistant’s ${adding.name || 'device'}. Its blanks couldn’t be filled: ${messageOf(err)}`
                  );
                  return false;
                });
              if (!filled) return;
            }
            banner.setMessage(`Added ${deviceTitle(device)}, linked to Home Assistant’s ${adding.name || 'device'}.`);
          }}
        />
      )}
    </div>
  );
}
