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
import { useMemo, useState, type ReactNode } from 'react';
import {
  MATCH_REASONS,
  deviceDetails,
  deviceItems,
  haDetails,
  haLabel,
  haPage,
  homeAssistantItems,
} from '../../../lib/homeAssistantItems.js';
import { useLinkHomeAssistant, useUpdateDevice } from '../../../lib/mutations.js';
import { useAreaList, useDeviceList, useHomeAssistantDevices, useMeta } from '../../../lib/queries.js';
import { cx } from '../../../lib/cx.js';
import { AddScanModal } from '../../AddScanModal.js';
import { Button, TextButton, textButtonClass } from '../../Button.js';
import { panelClass } from '../../Card.js';
import { Chip } from '../../Chip.js';
import { TextInput } from '../../Field.js';
import { FindPicker, PickerButton } from '../../FindPicker.js';
import { Notice } from '../../Notice.js';
import { Segmented } from '../../Segmented.js';
import { SettingsGroup } from '../SettingsGroup.js';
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
function TabList({ empty, children }: { empty: string; children: ReactNode[] }) {
  if (children.length === 0) return <p className="px-1 py-3 text-muted">{empty}</p>;
  return <ul className={cx(panelClass, 'max-h-128 overflow-y-auto divide-y divide-line')}>{children}</ul>;
}

/** A row's name, a word on it, and the line under it. */
function RowText({ name, chips, details }: { name: string; chips?: ReactNode; details: string }) {
  return (
    <div className="min-w-0">
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{name || 'Unnamed device'}</span>
        {chips}
      </span>
      {details && <span className="block text-muted">{details}</span>}
    </div>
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
 * searchable picker. Nothing in the first two tabs is linked until **Link** is pressed.
 */
export function HomeAssistantMatch({ banner, onDone }: { banner: Banner; onDone: () => void }) {
  const devices = useDeviceList();
  const areas = useAreaList();
  const query = useHomeAssistantDevices();
  // Remade after each Link, so the suggestions are worked out again from what's now linked.
  const [round, setRound] = useState(0);

  return (
    <SettingsGroup title="Match devices with Home Assistant">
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
          key={round}
          banner={banner}
          devices={devices}
          areas={areas}
          haUrl={query.data.url}
          haDevices={query.data.devices}
          refreshing={query.isFetching}
          onRefresh={() => void query.refetch()}
          onLinked={() => setRound((r) => r + 1)}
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
  refreshing: boolean;
  onRefresh: () => void;
  onLinked: () => void;
  onDone: () => void;
}

/** What the picker is open for. */
type Picking =
  { for: 'device'; device: Device; change: boolean } | { for: 'homeAssistant'; ha: HomeAssistantDevice } | null;

function MatchList({
  banner,
  devices,
  areas,
  haUrl,
  haDevices,
  refreshing,
  onRefresh,
  onLinked,
  onDone,
}: MatchListProps) {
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

  const choose = (deviceId: string, haDeviceId: string) => {
    setChoices((prev) => new Map(prev).set(deviceId, haDeviceId));
    setTicked((prev) => new Set(prev).add(deviceId));
  };
  const tick = (deviceId: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(deviceId);
      else next.delete(deviceId);
      return next;
    });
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
      onLinked();
    });

  /** Links one device straight away: Change, and Link to a device here. */
  const linkNow = (device: Device, ha: HomeAssistantDevice) =>
    banner.runAction('The device couldn’t be linked', async () => {
      const result = await link.mutateAsync([{ deviceId: device.id, haDeviceId: ha.id }]);
      if (!result.linked) throw new Error('Another device is already linked to that Home Assistant device.');
      banner.setMessage(`${deviceTitle(device)} is linked to Home Assistant’s ${ha.name || 'device'}.`);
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
    return (
      <li key={device.id} className="flex items-start gap-3 px-3 py-2.5">
        <input
          type="checkbox"
          checked={ticked.has(device.id) && Boolean(choice)}
          disabled={!choice}
          aria-label={`Link ${title}`}
          onChange={(e) => tick(device.id, e.target.checked)}
          className="accent-brand-600 mt-1"
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <RowText
            name={title}
            details={deviceDetails(device, areaNameOf(device))}
            chips={
              <>
                {reason && <Chip tone="brand">{reason}</Chip>}
                {isHa(device) && <Chip tone="amber">Its Home Assistant device is gone</Chip>}
                {device.externalSource && !isHa(device) && (
                  <Chip tone="amber">Replaces its id from {device.externalSource}</Chip>
                )}
              </>
            }
          />
          <PickerButton
            aria-label={`Home Assistant device for ${title}`}
            label={chosen ? haLabel(chosen) : null}
            placeholder="Choose its Home Assistant device…"
            onClick={() => setPicking({ for: 'device', device, change: false })}
          />
        </div>
      </li>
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
      <p className="text-soft leading-relaxed">
        Home Assistant has {plural(haDevices.length, 'device')}.{' '}
        {toLink.length === 0
          ? 'Every device here is linked to one of them.'
          : suggested.length
            ? `${plural(suggested.length, 'device here looks', 'devices here look')} like one of them. Check each before linking.`
            : 'None of the devices here clearly matches one of them: pick each by hand.'}{' '}
        <TextButton disabled={refreshing} onClick={onRefresh}>
          {refreshing ? 'Reading…' : 'Read again'}
        </TextButton>
      </p>
      {gone.length > 0 && (
        <Notice tone="warning">
          {plural(gone.length, 'device is', 'devices are')} linked to a Home Assistant device that isn’t there anymore.
          Pick {gone.length === 1 ? 'its' : 'their'} Home Assistant device again under Pick by hand.
        </Notice>
      )}

      <Segmented
        label="Devices to match"
        kind="tabs"
        options={tabs}
        value={tab}
        onChange={setTab}
        className="grid-cols-2 sm:grid-cols-4"
        optionClassName="px-2 py-1.5"
      />

      <div role="tabpanel" aria-label={tabName} className="space-y-2">
        {tab === 'suggested' && (
          <TabList empty="Nothing to suggest: the devices left to link are under Pick by hand.">
            {suggested.map(pickRow)}
          </TabList>
        )}
        {tab === 'pick' && <TabList empty="Nothing to pick by hand.">{byHand.map(pickRow)}</TabList>}
        {tab === 'linked' && (
          <TabList empty="No devices are linked yet.">
            {linked.map((device) => {
              const ha = haById.get(device.externalId!)!;
              return (
                <li key={device.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 py-2.5">
                  <RowText name={deviceTitle(device)} details={`→ ${haLabel(ha)}`} />
                  <span className="flex flex-wrap gap-3">
                    <TextButton onClick={() => setPicking({ for: 'device', device, change: true })}>Change</TextButton>
                    <TextButton disabled={update.isPending} onClick={() => void forget(device)}>
                      Forget
                    </TextButton>
                    <OpenInHomeAssistant url={haUrl} id={ha.id} />
                  </span>
                </li>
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

      <div className="flex flex-wrap items-center gap-2">
        {toLink.length > 0 && (
          <Button variant="primary" disabled={picked.length === 0 || link.isPending} onClick={() => void runLink()}>
            {link.isPending ? 'Linking…' : picked.length ? `Link ${plural(picked.length, 'device')}` : 'Link'}
          </Button>
        )}
        <Button onClick={onDone}>Done</Button>
        {toLink.length > 0 && picked.length > 0 && (
          <span className="text-muted">Ticked in Suggested and Pick by hand.</span>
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
