import {
  HOME_ASSISTANT_SOURCE,
  deviceTitle,
  homeAssistantProtocol,
  matchesWords,
  plural,
  suggestHomeAssistantLinks,
  type Area,
  type Device,
  type HomeAssistantDevice,
} from '@pairbasket/shared';
import { Check, Link2, RefreshCw } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import {
  MATCH_REASONS,
  deviceDetails,
  deviceItems,
  haDetails,
  haPage,
  homeAssistantItems,
} from '../../../lib/homeAssistantItems.js';
import { useLinkHomeAssistant, useUpdateDevice } from '../../../lib/mutations.js';
import { useAreaList, useDeviceList, useHomeAssistantDevices, useMeta } from '../../../lib/queries.js';
import { cx } from '../../../lib/cx.js';
import { AddScanModal } from '../../AddScanModal.js';
import { Button, TextButton, textButtonClass } from '../../Button.js';
import { panelClass } from '../../Card.js';
import { Checkbox } from '../../Checkbox.js';
import { Chip } from '../../Chip.js';
import { TextInput } from '../../Field.js';
import { FindPicker } from '../../FindPicker.js';
import { Notice } from '../../Notice.js';
import { Segmented } from '../../Segmented.js';
import { SettingsGroup } from '../SettingsGroup.js';
import { MatchHeader, MatchRow, MatchTarget } from './MatchRow.js';
import { MatchSummary } from './MatchSummary.js';
import type { Banner } from '../useBanner.js';

type Tab = 'suggested' | 'pick' | 'linked' | 'missing';
type Kind = 'codes' | 'all';

const KINDS = [
  { value: 'codes', label: 'Can have codes' },
  { value: 'all', label: 'All' },
] as const;

const HIDDEN_KEY = 'pb.homeAssistant.hidden';
const readHidden = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
};

/** A tab's label: its name and how many it holds. */
const tabLabel = (name: string, count: number) => (
  <>
    <span>{name}</span>
    <span className="tabular-nums text-muted">{count}</span>
  </>
);

/** A list in a tab, or what's said when it's empty. */
function TabList({ empty, header, children }: { empty: string; header?: ReactNode; children: ReactNode[] }) {
  if (children.length === 0) return <p className="px-1 py-3 text-muted">{empty}</p>;
  return (
    <ul className={cx(panelClass, '@container max-h-128 overflow-y-auto divide-y divide-line')}>
      {header}
      {children}
    </ul>
  );
}

/** A row's name, a word on it, and the line under it. */
function RowText({ name, chips, details }: { name: string; chips?: ReactNode; details: string }) {
  return (
    <span className="block min-w-0">
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{name || 'Unnamed device'}</span>
        {chips}
      </span>
      {details && (
        <span className="block truncate text-muted" title={details}>
          {details}
        </span>
      )}
    </span>
  );
}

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
  const update = useUpdateDevice();
  const meta = useMeta().data;
  const httpsPort = meta?.httpsEnabled ? meta.publicHttpsPort : null;

  const areaNames = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const areaNameOf = (device: Device) => (device.areaId ? (areaNames.get(device.areaId) ?? null) : null);
  const haById = useMemo(() => new Map(haDevices.map((ha) => [ha.id, ha])), [haDevices]);

  // Worked out once per round: the lists stay put while choices are made.
  const [suggestions] = useState(() => suggestHomeAssistantLinks(devices, haDevices, areaNames));
  const [choices, setChoices] = useState<ReadonlyMap<string, string>>(
    () => new Map([...suggestions].map(([deviceId, s]) => [deviceId, s.haDeviceId]))
  );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(suggestions.keys()));
  const [picking, setPicking] = useState<Picking>(null);
  const [adding, setAdding] = useState<HomeAssistantDevice | null>(null);
  const [hidden, setHidden] = useState(readHidden);
  const [showHidden, setShowHidden] = useState(false);
  const [kind, setKind] = useState<Kind>('codes');
  const [search, setSearch] = useState('');

  const isHa = (d: Device) => d.externalSource === HOME_ASSISTANT_SOURCE;
  const linked = devices.filter((d) => isHa(d) && haById.has(d.externalId!));
  // Linked to a Home Assistant device that isn't there anymore: to pick again.
  const gone = devices.filter((d) => isHa(d) && !haById.has(d.externalId!));
  const unlinked = devices.filter((d) => !isHa(d));
  const suggested = unlinked.filter((d) => suggestions.has(d.id));
  const byHand = [...unlinked.filter((d) => !suggestions.has(d.id)), ...gone];
  const toLink = [...suggested, ...byHand];

  const byId = new Map(devices.map((d) => [d.id, d]));
  const linkedTo = new Map(linked.map((d) => [d.externalId!, d]));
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
  const linkedDevices = new Map(linked.map((d) => [d.id, `Linked to ${haById.get(d.externalId!)!.name}`]));

  const missingAll = haDevices.filter((ha) => !linkedTo.has(ha.id) && !chosenFor.has(ha.id));
  const missingOfKind = missingAll.filter((ha) => kind === 'all' || homeAssistantProtocol(ha.integration) !== null);
  const hiddenCount = missingOfKind.filter((ha) => hidden.has(ha.id)).length;
  const missingShown = missingOfKind.filter(
    (ha) =>
      (showHidden || !hidden.has(ha.id)) &&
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
  const setHiddenSaved = (next: Set<string>) => {
    setHidden(next);
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
  };

  const runLink = () =>
    banner.runAction('The devices couldn’t be linked', async () => {
      const result = await link.mutateAsync(picked.map((d) => ({ deviceId: d.id, haDeviceId: choices.get(d.id)! })));
      const notLinked = result.results.length - result.linked;
      banner.setMessage(
        `Linked ${plural(result.linked, 'device')} to Home Assistant.` +
          (notLinked
            ? ` ${plural(notLinked, 'device wasn’t', 'devices weren’t')} linked: another device has its Home Assistant device, or it was deleted.`
            : '')
      );
      if (result.linked === toLink.length) setTab('linked');
    });

  /** Links one device straight away, which moves it to Linked: a row's Link, Change, and Link to a device here. */
  const linkNow = (device: Device, ha: HomeAssistantDevice) =>
    banner.runAction('The device couldn’t be linked', async () => {
      const result = await link.mutateAsync([{ deviceId: device.id, haDeviceId: ha.id }]);
      if (!result.linked) throw new Error('Another device is already linked to that Home Assistant device.');
      banner.setMessage(`${deviceTitle(device)} is linked to Home Assistant’s ${ha.name || 'device'}.`);
      // The last one to link: what's left to see is what's linked.
      if (tab !== 'missing' && toLink.length === 1 && toLink[0]!.id === device.id) setTab('linked');
    });

  const forget = (device: Device) =>
    banner.runAction('The link couldn’t be forgotten', async () => {
      await update.mutateAsync({ id: device.id, changes: { external: null } });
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
        dimmed={!selected}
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
            chips={
              <>
                {isHa(device) && <Chip tone="amber">Its Home Assistant device is gone</Chip>}
                {device.externalSource && !isHa(device) && (
                  <Chip tone="amber">Replaces its id from {device.externalSource}</Chip>
                )}
              </>
            }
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
    { value: 'suggested', label: tabLabel('Suggested', suggested.length) },
    { value: 'pick', label: tabLabel('Pick by hand', byHand.length) },
    { value: 'linked', label: tabLabel('Linked', linked.length) },
    { value: 'missing', label: tabLabel('Not in PairBasket', missingOfKind.length) },
  ] as const;
  const tabName = { suggested: 'Suggested', pick: 'Pick by hand', linked: 'Linked', missing: 'Not in PairBasket' }[tab];

  return (
    <div className="space-y-3">
      <MatchSummary
        devices={devices.length}
        linked={linked.length}
        haDevices={haDevices.length}
        haWithCodes={haDevices.filter((ha) => homeAssistantProtocol(ha.integration) !== null).length}
      />
      {gone.length > 0 && (
        <Notice tone="warning">
          {plural(gone.length, 'device is', 'devices are')} linked to a Home Assistant device that isn’t there anymore.
          Pick {gone.length === 1 ? 'its' : 'their'} Home Assistant device again under Pick by hand.
        </Notice>
      )}

      <Segmented label="Devices to match" kind="tabs" options={tabs} value={tab} onChange={setTab} look="underline" />

      <div role="tabpanel" aria-label={tabName} className="space-y-2">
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
              const ha = haById.get(device.externalId!)!;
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
              Home Assistant’s devices that no device here is linked to: often ones whose codes aren’t saved yet. Add
              one to scan its code, or link it to a device you’ve already saved.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <TextInput
                type="search"
                size="sm"
                aria-label="Search Home Assistant’s devices"
                placeholder="Search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-48"
              />
              <Segmented
                label="Which devices"
                kind="radio"
                options={KINDS}
                value={kind}
                onChange={setKind}
                className="inline-grid grid-cols-2"
                optionClassName="px-2.5 py-1"
              />
              {hiddenCount > 0 && (
                <TextButton tone="muted" onClick={() => setShowHidden((s) => !s)}>
                  {showHidden ? 'Leave out hidden' : `Show ${hiddenCount} hidden`}
                </TextButton>
              )}
            </div>
            <TabList empty={search ? 'Nothing matches.' : 'Every device in Home Assistant is linked.'}>
              {missingShown.map((ha) => (
                <li key={ha.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 py-2.5">
                  <RowText name={ha.name} details={haDetails(ha)} />
                  <span className="flex flex-wrap gap-3">
                    <TextButton onClick={() => setAdding(ha)}>Add to PairBasket</TextButton>
                    <TextButton onClick={() => setPicking({ for: 'homeAssistant', ha })}>
                      Link to a device here
                    </TextButton>
                    <OpenInHomeAssistant url={haUrl} id={ha.id} />
                    {hidden.has(ha.id) ? (
                      <TextButton
                        tone="muted"
                        onClick={() => setHiddenSaved(new Set([...hidden].filter((id) => id !== ha.id)))}>
                        Unhide
                      </TextButton>
                    ) : (
                      <TextButton tone="muted" onClick={() => setHiddenSaved(new Set(hidden).add(ha.id))}>
                        Hide
                      </TextButton>
                    )}
                  </span>
                </li>
              ))}
            </TabList>
          </>
        )}
      </div>

      {/* Stays in view at the bottom while the page scrolls. */}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-surface/95 px-1 py-3 backdrop-blur">
        {toLink.length > 0 && (
          <Button variant="primary" disabled={picked.length === 0 || link.isPending} onClick={() => void runLink()}>
            <Link2 aria-hidden="true" className="size-3.5" />
            {link.isPending ? 'Linking…' : picked.length ? `Link ${plural(picked.length, 'device')}` : 'Link'}
          </Button>
        )}
        <Button onClick={onDone}>Done</Button>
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
              items={homeAssistantItems(device, haDevices, areaName, takenFor(device.id))}
              value={picking.change ? device.externalId : (choices.get(device.id) ?? null)}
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
            const result = await link.mutateAsync([{ deviceId: device.id, haDeviceId: adding.id }]);
            banner.setMessage(
              result.linked
                ? `Added ${deviceTitle(device)}, linked to Home Assistant’s ${adding.name || 'device'}.`
                : `Added ${deviceTitle(device)}. It couldn’t be linked: another device has that Home Assistant device.`
            );
          }}
        />
      )}
    </div>
  );
}
