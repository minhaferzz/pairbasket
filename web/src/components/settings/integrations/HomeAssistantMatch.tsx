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
} from '@pairbasket/shared';
import { Check, Ellipsis, Link2, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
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
import { cx } from '../../../lib/cx.js';
import { ActionMenu, type ActionMenuItem } from '../../ActionMenu.js';
import { AddScanModal } from '../../AddScanModal.js';
import { Button, iconButtonClass, TextButton, textButtonClass } from '../../Button.js';
import { Checkbox, CheckboxLabel } from '../../Checkbox.js';
import { Chip } from '../../Chip.js';
import { TextInput } from '../../Field.js';
import { FindPicker } from '../../FindPicker.js';
import { Notice } from '../../Notice.js';
import { Segmented } from '../../Segmented.js';
import { SettingsGroup } from '../SettingsGroup.js';
import { MatchHeader, MatchRow, MatchTarget, RowText, TabList, listRowClass, stickyFooterClass } from './MatchRow.js';
import { MatchSummary } from './MatchSummary.js';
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

/** A Home Assistant device on the right of a MatchRow, with why it's suggested. */
/**
 * A Home Assistant device on the right of a MatchRow: its name and details, then why it's
 * suggested, last and quiet, so the name and details read together.
 */
const HaText = ({ ha, reason }: { ha: HomeAssistantDevice; reason?: string | null }) => (
  <span className="block min-w-0">
    <RowText name={ha.name} details={haDetails(ha)} />
    {reason && (
      <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-brand-600 dark:text-brand-400">
        <Check aria-hidden="true" className="size-3 shrink-0" />
        {reason}
      </span>
    )}
  </span>
);

/**
 * A Home Assistant device no device here is linked to: its name and details, one button for
 * what's most often wanted (adding it, or for an ignored one, bringing it back), and the rest in
 * a ⋯ menu, so a long list doesn't read as rows of links.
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
  const items: ActionMenuItem[] = [
    ...(ignored
      ? [
          {
            key: 'add',
            label: 'Add to PairBasket',
            description: 'A new device, filled in from this one',
            onSelect: onAdd,
          },
        ]
      : []),
    { key: 'link', label: 'Link to a device here', description: 'One already in PairBasket', onSelect: onLink },
    { key: 'open', label: 'Open in Home Assistant', href: haPage(haUrl, ha.id), external: true },
    ...(ignored
      ? []
      : [
          {
            key: 'ignore',
            label: 'Ignore',
            description: 'Not suggested or counted; listed under Show ignored',
            onSelect: () => onIgnore(true),
            separated: true,
          },
        ]),
  ];
  return (
    <li className={listRowClass}>
      <span className="min-w-0 flex-1">
        <RowText name={ha.name} details={haDetails(ha)} />
      </span>
      {ignored ? (
        <Button size="sm" disabled={busy} onClick={() => onIgnore(false)} aria-label={`Stop ignoring ${name}`}>
          <Undo2 aria-hidden="true" className="size-3.5" />
          Stop ignoring
        </Button>
      ) : (
        <Button size="sm" onClick={onAdd} aria-label={`Add ${name} to PairBasket`}>
          <Plus aria-hidden="true" className="size-3.5" />
          <span className="hidden @md:inline">Add to PairBasket</span>
          <span className="@md:hidden">Add</span>
        </Button>
      )}
      <ActionMenu
        label={`More for ${name}`}
        icon={<Ellipsis aria-hidden="true" className="size-4" />}
        iconOnly
        align="right"
        items={items}
        buttonClassName={iconButtonClass({ size: 'sm' })}
      />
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

  return (
    <SettingsGroup
      title="Match devices with Home Assistant"
      action={
        query.data && (
          // Reads Home Assistant's devices again: after renaming or adding one there.
          <TextButton
            tone="muted"
            title="Read Home Assistant’s devices again"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}>
            <RefreshCw aria-hidden="true" className={cx('size-3.5', query.isFetching && 'animate-spin')} />
            {query.isFetching ? 'Refreshing…' : 'Refresh'}
          </TextButton>
        )
      }>
      {query.isPending ? (
        <p className="text-muted">Reading Home Assistant’s devices…</p>
      ) : query.error ? (
        <div className="space-y-3">
          <Notice>{query.error.message || 'Home Assistant’s devices couldn’t be read.'}</Notice>
          <div className="flex gap-2">
            <Button onClick={() => void query.refetch()}>Try again</Button>
            <Button onClick={onDone}>Back</Button>
          </div>
        </div>
      ) : (
        <MatchList
          // Worked out again when Home Assistant's devices are read again, not after each link.
          key={query.dataUpdatedAt}
          banner={banner}
          devices={devices}
          areas={areas}
          haUrl={query.data.url}
          haDevices={query.data.devices}
          onDone={onDone}
        />
      )}
    </SettingsGroup>
  );
}

interface MatchListProps {
  banner: Banner;
  devices: Device[];
  areas: Area[];
  haUrl: string;
  haDevices: HomeAssistantDevice[];
  onDone: () => void;
}

/** What the picker is open for. */
type Picking =
  { for: 'device'; device: Device; change: boolean } | { for: 'homeAssistant'; ha: HomeAssistantDevice } | null;

function MatchList({ banner, devices, areas, haUrl, haDevices, onDone }: MatchListProps) {
  const link = useLinkHomeAssistant();
  const fillBlanksNow = useFillFromHomeAssistant();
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

  const [tab, setTab] = useState<Tab>(() => (suggested.length ? 'suggested' : byHand.length ? 'pick' : 'linked'));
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

  const runLink = () =>
    banner.runAction('The devices couldn’t be linked', async () => {
      const result = await link.mutateAsync(picked.map((d) => ({ deviceId: d.id, haDeviceId: choices.get(d.id)! })));
      const notLinked = result.results.length - result.linked;
      const linkedMessage =
        `Linked ${plural(result.linked, 'device')} to Home Assistant.` +
        (notLinked
          ? ` ${plural(notLinked, 'device wasn’t', 'devices weren’t')} linked: another device has its Home Assistant device, or it was deleted.`
          : '');
      banner.setMessage(linkedMessage);
      if (result.linked === toLink.length) setTab('linked');
      banner.setMessage(linkedMessage + (await fillLinked(linkedPairs(result))));
    });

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

  const tabs = [
    { value: 'suggested', label: 'Suggested', count: suggested.length },
    { value: 'pick', label: 'Pick by hand', count: byHand.length },
    { value: 'linked', label: 'Linked', count: linked.length },
    { value: 'missing', label: 'Not in PairBasket', count: missingToDo.length },
  ] as const;
  const tabName = { suggested: 'Suggested', pick: 'Pick by hand', linked: 'Linked', missing: 'Not in PairBasket' }[tab];

  return (
    <div className="space-y-3">
      <MatchSummary
        devices={devices.length}
        linked={linked.length}
        haDevices={haDevices.length}
        haWithCodes={
          haDevices.filter((ha) => homeAssistantProtocol(ha.integration) !== null && !ignored.has(ha.id)).length
        }
        ignored={haDevices.filter((ha) => ignored.has(ha.id)).length}
      />
      {gone.length > 0 && (
        <Notice tone="warning">
          {plural(gone.length, 'device is', 'devices are')} linked to a Home Assistant device that isn’t there anymore.
          Pick {gone.length === 1 ? 'its' : 'their'} Home Assistant device again under Pick by hand.
        </Notice>
      )}

      <Segmented label="Devices to match" kind="tabs" options={tabs} value={tab} onChange={setTab} look="underline" />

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
              Not linked to anything here yet. <strong className="font-medium text-soft">Add</strong> one to save its
              code, or link it to a saved device from{' '}
              {/* The row's ⋯ button, drawn small, so it reads as that button and not as "…". */}
              <span
                aria-hidden="true"
                className="inline-flex items-center rounded-md border border-line-strong px-1 align-middle text-soft">
                <Ellipsis className="size-3.5" />
              </span>
              <span className="sr-only">its More menu</span>.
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
                  onAdd={() => setAdding(ha)}
                  onLink={() => setPicking({ for: 'homeAssistant', ha })}
                  onIgnore={(on) => void setIgnored(ha, on)}
                />
              ))}
            </TabList>
          </>
        )}
      </div>

      {/* Stays in view at the bottom while the page scrolls. */}
      <div className={stickyFooterClass}>
        {toLink.length > 0 && (
          <Button
            variant="primary"
            disabled={picked.length === 0 || link.isPending || fillBlanksNow.isPending}
            onClick={() => void runLink()}>
            <Link2 aria-hidden="true" className="size-3.5" />
            {link.isPending ? 'Linking…' : picked.length ? `Link ${plural(picked.length, 'device')}` : 'Link'}
          </Button>
        )}
        <Button onClick={onDone}>Done</Button>
        <CheckboxLabel
          checked={fillBlanks}
          onChange={setFillBlanks}
          title="As each device is linked, fill its empty manufacturer, model, serial number and area from its Home Assistant device. Fields with a value aren’t changed.">
          Fill blanks from Home Assistant
        </CheckboxLabel>
        {toLink.length > 0 && (
          <span className="ml-auto text-muted" aria-live="polite">
            {picked.length > 0 ? (
              <>
                <span className="font-semibold text-control">{picked.length}</span> selected
                {elsewhere && ` (${elsewhere})`} · <TextButton onClick={() => setTicked(new Set())}>Clear</TextButton>
              </>
            ) : (
              'Select matches to link them together, or link one with its Link.'
            )}
          </span>
        )}
      </div>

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
          onClose={() => setAdding(null)}
          prefill={{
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
