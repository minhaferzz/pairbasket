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
import { Check, Ellipsis, Link2, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
} from '../../../lib/queries.js';
import { api } from '../../../lib/api.js';
import { cx } from '../../../lib/cx.js';
import { ActionMenu, type ActionMenuItem } from '../../ActionMenu.js';
import { AddScanModal } from '../../AddScanModal.js';
import { Button, iconButtonClass, TextButton, textButtonClass } from '../../Button.js';
import { Checkbox, CheckboxLabel } from '../../Checkbox.js';
import { Chip } from '../../Chip.js';
import { useConfirm } from '../../Confirm.js';
import { TextInput } from '../../Field.js';
import { FindPicker } from '../../FindPicker.js';
import { Notice } from '../../Notice.js';
import { Segmented } from '../../Segmented.js';
import { SettingsGroup } from '../SettingsGroup.js';
import { cardClass } from '../../Card.js';
import { ListSelectHeader, MatchHeader, MatchRow, MatchTarget, RowText, StickyFooter, TabList } from './MatchRow.js';
import { MatchSummary } from './MatchSummary.js';
import { SmartStartNote } from './SmartStartNote.js';
import type { Banner } from '../useBanner.js';

/** An error's message, for a sentence that ends with it. */
const messageOf = (err: unknown) => (err instanceof Error && err.message) || 'something went wrong.';

type Tab = 'suggested' | 'pick' | 'linked' | 'missing';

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

/** The footer button's words for what it does: "Link 15 devices", "Import 5 devices", "Link 15 · Import 5". */
function actionLabel(links: number, imports: number): string {
  if (links && imports) return `Link ${links} · Import ${imports}`;
  if (imports) return `Import ${plural(imports, 'device')}`;
  return links ? `Link ${plural(links, 'device')}` : 'Link';
}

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

/**
 * What linking and importing will do, for the dialog that asks first: from the import's dry
 * run, so it says what will happen to each, not what's hoped.
 */
function ImportPreview({ links, preview }: { links: number; preview: ScriptImportResult }) {
  const { counts, areasCreated } = preview;
  const skipped = notImported(preview);
  const lines = [
    links > 0 && `Link ${plural(links, 'device')} to ${links === 1 ? 'its' : 'their'} Home Assistant device.`,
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
 * A Home Assistant device no device here is linked to: its name and details, then its two ways
 * in, side by side: adding it as a new device, or linking it to one already here (for an ignored
 * one, bringing it back), with the rest in a ⋯ menu. While its list is narrow, the buttons go on
 * a line of their own under the text, so the text has the width. One ticked to import is
 * decided: it says so in place of the buttons, and its menu only opens it in Home Assistant,
 * until it's unticked.
 */
function MissingRow({
  ha,
  haUrl,
  ignored,
  busy,
  check,
  importing = false,
  onAdd,
  onLink,
  onIgnore,
}: {
  ha: HomeAssistantDevice;
  /** Its checkbox to import it, or a space as wide, in a list where some have one. */
  check?: ReactNode;
  /** Ticked to import. */
  importing?: boolean;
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
  const items: ActionMenuItem[] = importing
    ? [open]
    : ignored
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
    <li
      className={cx(
        'grid items-center gap-x-3 gap-y-2 px-4 py-2.5 @lg:flex',
        check ? 'grid-cols-[auto_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'
      )}>
      {check}
      <span className="min-w-0 @lg:flex-1">
        <RowText name={ha.name} chips={<CodeChip ha={ha} />} details={haDetails(ha)} wrap />
      </span>
      {/* While narrow: Add and Link share the line, and ⋯ is at its right end, so its menu
          opens leftwards over the row instead of past the list's edge. */}
      <span className={cx('flex items-center gap-2 @lg:shrink-0', Boolean(check) && 'col-start-2')}>
        {ignored ? (
          <Button size="sm" disabled={busy} onClick={() => onIgnore(false)} aria-label={`Stop ignoring ${name}`}>
            <Undo2 aria-hidden="true" className="size-3.5" />
            Stop ignoring
          </Button>
        ) : importing ? (
          <span className="inline-flex h-8 items-center gap-1 text-muted">
            <Check aria-hidden="true" className="size-3.5" />
            Will be imported
          </span>
        ) : (
          <>
            <Button size="sm" className="flex-1 @lg:flex-none" onClick={onAdd} aria-label={`Add ${name} to PairBasket`}>
              <Plus aria-hidden="true" className="size-3.5" />
              <span className="hidden @2xl:inline">Add to PairBasket</span>
              <span className="@2xl:hidden">Add</span>
            </Button>
            <Button
              size="sm"
              className="flex-1 @lg:flex-none"
              onClick={onLink}
              aria-label={`Link ${name} to a device here`}>
              <Link2 aria-hidden="true" className="size-3.5" />
              <span className="hidden @2xl:inline">Link to a device here</span>
              <span className="@2xl:hidden">Link</span>
            </Button>
          </>
        )}
        <span className="ml-auto">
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

const OpenInHomeAssistant = ({ url, id }: { url: string; id: string }) => (
  <a className={textButtonClass()} href={haPage(url, id)} target="_blank" rel="noreferrer">
    Open in Home Assistant
  </a>
);

/**
 * The matching screen, under Settings › Integrations › Home Assistant, in tabs: devices with a
 * suggested Home Assistant device (ticked), devices to pick one for, devices already linked, and
 * Home Assistant's devices no device here is linked to. A Home Assistant device is found in a
 * searchable picker. Nothing in the first two tabs is linked until a row's **Link**, or the
 * footer's **Link N devices** for those selected, is pressed; linking keeps every other choice.
 */
export function HomeAssistantMatch({ banner, onDone }: { banner: Banner; onDone: () => void }) {
  const devices = useDeviceList();
  const areas = useAreaList();
  const query = useHomeAssistantDevices();

  const title = 'Match devices with Home Assistant';
  // Reads Home Assistant's devices again: after renaming or adding one there.
  const refresh = (
    <TextButton
      tone="muted"
      title="Read Home Assistant’s devices again"
      disabled={query.isFetching}
      onClick={() => void query.refetch()}>
      <RefreshCw aria-hidden="true" className={cx('size-3.5', query.isFetching && 'animate-spin')} />
      {query.isFetching ? 'Refreshing…' : 'Refresh'}
    </TextButton>
  );

  if (query.isPending) {
    return (
      <SettingsGroup title={title}>
        <p className="text-muted">Reading Home Assistant’s devices…</p>
      </SettingsGroup>
    );
  }
  if (query.error) {
    return (
      <SettingsGroup title={title}>
        <div className="space-y-3">
          <Notice>{query.error.message || 'Home Assistant’s devices couldn’t be read.'}</Notice>
          <div className="flex gap-2">
            <Button onClick={() => void query.refetch()}>Try again</Button>
            <Button onClick={onDone}>Back</Button>
          </div>
        </div>
      </SettingsGroup>
    );
  }
  return (
    <MatchList
      // Worked out again when Home Assistant's devices are read again, not after each link.
      key={query.dataUpdatedAt}
      title={title}
      refresh={refresh}
      banner={banner}
      devices={devices}
      areas={areas}
      haUrl={query.data.url}
      haDevices={query.data.devices}
      smartStart={query.data.smartStart}
      onDone={onDone}
    />
  );
}

interface MatchListProps {
  title: string;
  /** The summary card's Refresh. */
  refresh: ReactNode;
  banner: Banner;
  devices: Device[];
  areas: Area[];
  haUrl: string;
  haDevices: HomeAssistantDevice[];
  smartStart: HomeAssistantSmartStart | undefined;
  onDone: () => void;
}

/** What the picker is open for. */
type Picking =
  { for: 'device'; device: Device; change: boolean } | { for: 'homeAssistant'; ha: HomeAssistantDevice } | null;

function MatchList({ title, refresh, banner, devices, areas, haUrl, haDevices, smartStart, onDone }: MatchListProps) {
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
  // Worked out once, when Home Assistant's devices are read: the lists stay put while choices are
  // made. Ignored devices aren't suggested.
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
  // The Z-Wave code Home Assistant has for the device being added, read ready for the form.
  const [addingCode, setAddingCode] = useState<ParseResponse | null>(null);
  // Home Assistant devices ticked to import, by id: only ones with a Z-Wave code can be.
  const [toImport, setToImport] = useState<ReadonlySet<string>>(new Set());
  const [showIgnored, setShowIgnored] = useState(false);
  const [withoutCodes, setWithoutCodes] = useState(false);
  const [search, setSearch] = useState('');

  const haIdOf = (d: Device) => externalIdFor(d, HOME_ASSISTANT_SOURCE);
  const isHa = (d: Device) => haIdOf(d) !== null;
  const linked = devices.filter((d) => isHa(d) && haById.has(haIdOf(d)!));
  // Linked to a Home Assistant device that isn't there anymore: to pick again.
  const gone = devices.filter((d) => isHa(d) && !haById.has(haIdOf(d)!));
  const unlinked = devices.filter((d) => !isHa(d));
  const suggested = unlinked.filter((d) => suggestions.has(d.id));
  const byHand = [...unlinked.filter((d) => !suggestions.has(d.id)), ...gone];
  const toLink = [...suggested, ...byHand];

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
  // Ignored ones are left out of the list and its count, and listed apart under Show ignored.
  const ignoredOfKind = missingOfKind.filter((ha) => ignored.has(ha.id));
  const missingToDo = missingOfKind.filter((ha) => !ignored.has(ha.id));
  const missingShown = (showIgnored ? ignoredOfKind : missingToDo).filter((ha) =>
    matchesWords(search, ha.name, ha.area, ha.manufacturer, ha.model, ha.integration)
  );

  // Those with a code can be imported without scanning; one ticked, then chosen for a device
  // here or ignored, isn't imported.
  const importable = missingToDo.filter((ha) => ha.zwaveDsk);
  const importing = importable.filter((ha) => toImport.has(ha.id));
  const tickImport = (ids: string[], on: boolean) =>
    setToImport((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const [tab, setTab] = useState<Tab>(() =>
    suggested.length ? 'suggested' : byHand.length ? 'pick' : importable.length ? 'missing' : 'linked'
  );
  const picked = toLink.filter((d) => ticked.has(d.id) && choices.get(d.id));
  // The selected rows on tabs other than this one, which Link links too: "3 on Pick by hand".
  const elsewhere = (
    [
      ['suggested', 'Suggested', suggested],
      ['pick', 'Pick by hand', byHand],
    ] as const
  )
    .filter(([value]) => value !== tab)
    .map(([, name, rows]) => [name, rows.filter((d) => picked.includes(d)).length] as const)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${count === picked.length ? 'all' : count} on ${name}`)
    .join(', ');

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
  const isSelected = (device: Device) => ticked.has(device.id) && Boolean(choices.get(device.id));
  const setIgnored = (ha: HomeAssistantDevice, on: boolean) =>
    banner.runAction(on ? 'It couldn’t be ignored' : 'It couldn’t be taken back', async () => {
      await ignore.mutateAsync(on ? { add: [ha.id] } : { remove: [ha.id] });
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
   * devices just linked from their Home Assistant devices. Says what it did, to add to the
   * message; an area PairBasket doesn't have is left for the Fill blanks screen, which asks.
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
        ? ` ${[...newAreas].join(', ')} ${newAreas.size === 1 ? 'isn’t an area' : 'aren’t areas'} in PairBasket yet: Fill blanks on the Home Assistant page can add ${newAreas.size === 1 ? 'it' : 'them'}.`
        : '')
    );
  };
  const linkedPairs = (result: Awaited<ReturnType<typeof link.mutateAsync>>) =>
    result.results.filter((r) => r.outcome === 'linked');

  /**
   * The footer's button: links the devices selected, then imports the Home Assistant devices
   * ticked under Not in PairBasket. An import is previewed first, and asked about: it adds
   * devices, and some may turn out to be saved already, in Trash, or not importable.
   */
  const runAll = () =>
    banner.runAction(
      importing.length ? 'The devices couldn’t be linked and imported' : 'The devices couldn’t be linked',
      async () => {
        const items = importing.map(toScriptDevice);
        if (items.length) {
          const preview = await api.importDevices(items, {
            dryRun: true,
            strategy: 'skip',
            source: HOME_ASSISTANT_SOURCE,
          });
          const go = await confirm({
            title: `${actionLabel(picked.length, items.length)}?`,
            message: <ImportPreview links={picked.length} preview={preview} />,
            confirmLabel: picked.length ? 'Link and import' : 'Import',
          });
          if (!go) return;
        }

        let message = '';
        let more = '';
        if (picked.length) {
          const result = await link.mutateAsync(
            picked.map((d) => ({ deviceId: d.id, haDeviceId: choices.get(d.id)! }))
          );
          const notLinked = result.results.length - result.linked;
          message =
            `Linked ${plural(result.linked, 'device')} to Home Assistant.` +
            (notLinked
              ? ` ${plural(notLinked, 'device wasn’t', 'devices weren’t')} linked: another device has its Home Assistant device, or it was deleted.`
              : '');
          banner.setMessage(message);
          if (result.linked === toLink.length && !items.length) setTab('linked');
          more = await fillLinked(linkedPairs(result));
        }
        if (items.length) {
          const result = await importNow.mutateAsync({
            devices: items,
            strategy: 'skip',
            source: HOME_ASSISTANT_SOURCE,
          });
          setToImport(new Set());
          message = [message, importedMessage(result)].filter(Boolean).join(' ');
        }
        banner.setMessage(message + more);
      }
    );

  /** Links one device straight away, which moves it to Linked: a row's Link, Change, and Link to a device here. */
  const linkNow = (device: Device, ha: HomeAssistantDevice) =>
    banner.runAction('The device couldn’t be linked', async () => {
      const result = await link.mutateAsync([{ deviceId: device.id, haDeviceId: ha.id }]);
      if (!result.linked) throw new Error('Another device is already linked to that Home Assistant device.');
      const linkedMessage = `${deviceTitle(device)} is linked to Home Assistant’s ${ha.name || 'device'}.`;
      banner.setMessage(linkedMessage);
      // The last one to link: what's left to see is what's linked.
      if (tab !== 'missing' && toLink.length === 1 && toLink[0]!.id === device.id) setTab('linked');
      banner.setMessage(linkedMessage + (await fillLinked(linkedPairs(result))));
    });

  const forget = (device: Device) =>
    banner.runAction('The link couldn’t be forgotten', async () => {
      await update.mutateAsync({ id: device.id, changes: { external: [{ source: HOME_ASSISTANT_SOURCE, id: null }] } });
      banner.setMessage(`${deviceTitle(device)} isn’t linked to Home Assistant anymore.`);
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
        end={
          <TextButton
            tone="muted"
            aria-label={`Link ${title} now`}
            disabled={!chosen || link.isPending}
            onClick={() => chosen && void linkNow(device, chosen)}>
            <Link2 aria-hidden="true" className="size-3.5" />
            Link
          </TextButton>
        }
      />
    );
  };

  /** The header of a tab's list: its checkbox selects every row in it that has a device chosen. */
  const pickHeader = (rows: Device[]) => {
    const selectable = rows.filter((d) => choices.get(d.id));
    const count = rows.filter(isSelected).length;
    return (
      <MatchHeader
        selection={{
          checked: count === 0 ? false : count === selectable.length ? true : 'mixed',
          count,
          disabled: selectable.length === 0,
          onChange: (all) =>
            tick(
              (all ? selectable : rows).map((d) => d.id),
              all
            ),
        }}
      />
    );
  };

  /**
   * Opens Add for a Home Assistant device, with its Z-Wave code filled in when Home Assistant has
   * it. A code that can't be read, or is saved on another device already, is left for the form.
   */
  const startAdding = async (ha: HomeAssistantDevice) => {
    let code: ParseResponse | null = null;
    if (ha.zwaveDsk) {
      code = await api.parsePayload(ha.zwaveDsk, 'zwave').catch(() => null);
      if (code?.duplicateDeviceId) code = null;
    }
    setAddingCode(code);
    setAdding(ha);
  };

  const tabs = [
    { value: 'suggested', label: 'Suggested', count: suggested.length },
    { value: 'pick', label: 'Pick by hand', count: byHand.length },
    { value: 'linked', label: 'Linked', count: linked.length },
    { value: 'missing', label: 'Not in PairBasket', count: missingToDo.length },
  ] as const;
  const tabName = { suggested: 'Suggested', pick: 'Pick by hand', linked: 'Linked', missing: 'Not in PairBasket' }[tab];

  return (
    <div className="space-y-4">
      <SettingsGroup title={title} action={refresh}>
        <MatchSummary
          devices={devices.length}
          linked={linked.length}
          haDevices={haDevices.length}
          haWithCodes={
            haDevices.filter((ha) => homeAssistantProtocol(ha.integration) !== null && !ignored.has(ha.id)).length
          }
          ignored={haDevices.filter((ha) => ignored.has(ha.id)).length}
        />
        <SmartStartNote smartStart={smartStart} />
        {gone.length > 0 && (
          <Notice tone="warning">
            {plural(gone.length, 'device is', 'devices are')} linked to a Home Assistant device that isn’t there
            anymore. Pick {gone.length === 1 ? 'its' : 'their'} Home Assistant device again under Pick by hand.
          </Notice>
        )}
      </SettingsGroup>

      {/* The matching itself, in a card of its own: its tabs along the top, its lists, and the footer.
          On a phone the tabs fill the card's top edge to edge, so the picked one's tint is cut to
          the card's rounded corners. */}
      <section aria-label="Devices to match" className={cx(cardClass, 'space-y-3 px-4 pb-1')}>
        <Segmented
          label="Devices to match"
          kind="tabs"
          options={tabs}
          value={tab}
          onChange={setTab}
          look="underline"
          className="-mx-4 overflow-hidden rounded-t-[15px] sm:overflow-visible sm:rounded-none sm:px-4 sm:pt-2"
        />

        <div role="tabpanel" aria-label={tabName} className="space-y-3">
          {tab === 'suggested' && (
            <TabList
              header={pickHeader(suggested)}
              empty="Nothing to suggest: the devices left to link are under Pick by hand.">
              {suggested.map(pickRow)}
            </TabList>
          )}
          {tab === 'pick' && (
            <TabList header={pickHeader(byHand)} empty="Nothing to pick by hand.">
              {byHand.map(pickRow)}
            </TabList>
          )}
          {tab === 'linked' && (
            <TabList header={<MatchHeader />} empty="No devices are linked yet.">
              {linked.map((device) => {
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
                    actions={
                      <>
                        <TextButton disabled={update.isPending} onClick={() => void forget(device)}>
                          Forget
                        </TextButton>
                        <OpenInHomeAssistant url={haUrl} id={ha.id} />
                      </>
                    }
                  />
                );
              })}
            </TabList>
          )}
          {tab === 'missing' && (
            <>
              <p className="text-muted">
                Not linked to anything here yet.
                {importable.length > 0 &&
                  ' Tick the ones with a Z-Wave code to import them with it, no scanning needed.'}{' '}
                <strong className="font-medium text-soft">Add</strong> one as a new device to save its code, or{' '}
                <strong className="font-medium text-soft">Link</strong> it to a device already here.
              </p>
              {/* The search, then its filter beside it, and Show ignored on the right; the search
                on a line of its own on a phone. The field fills its width, so the box sets it. */}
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
                {(ignoredOfKind.length > 0 || showIgnored) && (
                  <TextButton tone="muted" className="ml-auto" onClick={() => setShowIgnored((s) => !s)}>
                    {showIgnored ? 'Back to the list' : `Show ignored (${ignoredOfKind.length})`}
                  </TextButton>
                )}
              </div>
              {showIgnored && (
                <p className="text-muted">
                  Ignored devices aren’t suggested or counted. Stop ignoring one to bring it back.
                </p>
              )}
              <TabList
                header={
                  !showIgnored && importable.length > 0 ? (
                    <ListSelectHeader
                      label={`Select all with a Z-Wave code (${importable.length})`}
                      selection={{
                        checked:
                          importing.length === 0 ? false : importing.length === importable.length ? true : 'mixed',
                        count: importing.length,
                        disabled: false,
                        onChange: (all) =>
                          tickImport(
                            importable.map((ha) => ha.id),
                            all
                          ),
                      }}
                    />
                  ) : undefined
                }
                empty={
                  search
                    ? 'Nothing matches.'
                    : showIgnored
                      ? 'Nothing is ignored.'
                      : 'Every device in Home Assistant is linked or ignored.'
                }>
                {missingShown.map((ha) => (
                  <MissingRow
                    key={ha.id}
                    ha={ha}
                    haUrl={haUrl}
                    ignored={ignored.has(ha.id)}
                    busy={ignore.isPending}
                    importing={!showIgnored && toImport.has(ha.id)}
                    check={
                      showIgnored || importable.length === 0 ? undefined : ha.zwaveDsk ? (
                        <Checkbox
                          checked={toImport.has(ha.id)}
                          aria-label={`Import ${ha.name || 'Unnamed device'}`}
                          onChange={(e) => tickImport([ha.id], e.target.checked)}
                        />
                      ) : (
                        // Keeps the names in line with those that have a checkbox.
                        <span aria-hidden="true" className="size-4 shrink-0" />
                      )
                    }
                    onAdd={() => void startAdding(ha)}
                    onLink={() => setPicking({ for: 'homeAssistant', ha })}
                    onIgnore={(on) => void setIgnored(ha, on)}
                  />
                ))}
              </TabList>
            </>
          )}
        </div>

        {/* On a phone: Fill blanks and the count above, the button to go ahead across the width
            below, with Done at its right. The count spans both columns, right-aligned over Fill
            blanks' row, so the narrow column is only as wide as Done. */}
        <StickyFooter>
          {(toLink.length > 0 || importable.length > 0) && (
            <Button
              variant="primary"
              className="row-start-2"
              disabled={
                (picked.length === 0 && importing.length === 0) ||
                link.isPending ||
                importNow.isPending ||
                fillBlanksNow.isPending
              }
              onClick={() => void runAll()}>
              <Link2 aria-hidden="true" className="size-3.5" />
              {link.isPending || importNow.isPending ? 'Working…' : actionLabel(picked.length, importing.length)}
            </Button>
          )}
          <Button className="col-start-2 row-start-2" onClick={onDone}>
            Done
          </Button>
          <CheckboxLabel
            className="col-start-1 row-start-1"
            checked={fillBlanks}
            onChange={setFillBlanks}
            title="As each device is linked, fill its empty manufacturer, model, serial number and area from its Home Assistant device. Fields with a value aren’t changed.">
            Fill blanks<span className="hidden sm:inline"> from Home Assistant</span>
          </CheckboxLabel>
          {(toLink.length > 0 || importable.length > 0) && (
            <span
              className="col-span-2 col-start-1 row-start-1 justify-self-end text-right text-muted sm:ml-auto"
              aria-live="polite">
              {picked.length > 0 || importing.length > 0 ? (
                <>
                  {picked.length > 0 && (
                    <>
                      <span className="font-semibold text-control">{picked.length}</span>{' '}
                      {importable.length ? 'to link' : 'selected'}
                      {elsewhere && <span className="hidden sm:inline"> ({elsewhere})</span>}
                    </>
                  )}
                  {picked.length > 0 && importing.length > 0 && ', '}
                  {importing.length > 0 && (
                    <>
                      <span className="font-semibold text-control">{importing.length}</span> to import
                    </>
                  )}{' '}
                  ·{' '}
                  <TextButton
                    onClick={() => {
                      setTicked(new Set());
                      setToImport(new Set());
                    }}>
                    Clear
                  </TextButton>
                </>
              ) : (
                // A hint, for the room there is from `sm` up.
                <span className="hidden sm:inline">
                  {importable.length
                    ? 'Select matches to link, and Home Assistant devices with a Z-Wave code to import.'
                    : 'Select matches to link them together, or link one with its Link.'}
                </span>
              )}
            </span>
          )}
        </StickyFooter>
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
                if (picking.change) void linkNow(device, haById.get(haId)!);
                else choose(device.id, haId);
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
            void linkNow(byId.get(deviceId)!, ha);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {adding && (
        <AddScanModal
          httpsPort={httpsPort}
          onClose={() => {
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
            // The device is saved: a link or fill that fails says so here, and doesn't undo it.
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
            // The form filled in what it could; this adds the rest, such as its serial number.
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
