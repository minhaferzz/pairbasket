import {
  HOME_ASSISTANT_SOURCE,
  deviceTitle,
  plural,
  rankHomeAssistantDevices,
  suggestHomeAssistantLinks,
  type Device,
  type HomeAssistantDevice,
  type HomeAssistantMatchReason,
} from '@pairbasket/shared';
import { useMemo, useState } from 'react';
import { useLinkHomeAssistant, useUpdateDevice } from '../../../lib/mutations.js';
import { useAreaList, useDeviceList, useHomeAssistantDevices } from '../../../lib/queries.js';
import { Button, TextButton, textButtonClass } from '../../Button.js';
import { panelClass } from '../../Card.js';
import { Chip } from '../../Chip.js';
import { Notice } from '../../Notice.js';
import { Select } from '../../Select.js';
import { cx } from '../../../lib/cx.js';
import { SettingsGroup } from '../SettingsGroup.js';
import type { Banner } from '../useBanner.js';
import { PreviewSection } from './ImportPreview.js';

const REASONS: Record<HomeAssistantMatchReason, string> = {
  serial: 'Same serial number',
  model: 'Same maker, model and name',
  area: 'Same name and area',
};

/**
 * Integrations whose devices never have pairing codes (Home Assistant's own, phones, weather and
 * other online services), left out of "In Home Assistant, not in PairBasket".
 */
const NO_CODES = new Set([
  'mobile_app',
  'sun',
  'met',
  'met_eireann',
  'hassio',
  'backup',
  'google_translate',
  'radio_browser',
  'shopping_list',
  'openweathermap',
  'accuweather',
  'pirate_weather',
  'forecast_solar',
  'speedtestdotnet',
  'fastdotcom',
  'uptime',
  'cert_expiry',
  'workday',
  'season',
  'moon',
]);

const HIDDEN_KEY = 'pb.homeAssistant.hidden';
const readHidden = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
};

/** Its name, area, and maker and model, for a picker's option. */
const haLabel = (ha: HomeAssistantDevice) =>
  [ha.name || 'Unnamed device', ha.area, [ha.manufacturer, ha.model].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(' · ');

const pageOf = (url: string, haDeviceId: string) => `${url}/config/devices/device/${haDeviceId}`;

/** A row's lines under the name: its area and its maker and model. */
function deviceDetails(device: Device, areaNames: ReadonlyMap<string, string>) {
  return [
    device.areaId ? areaNames.get(device.areaId) : null,
    [device.manufacturer, device.model].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(' · ');
}

interface PickRowProps {
  device: Device;
  areaNames: ReadonlyMap<string, string>;
  haDevices: HomeAssistantDevice[];
  reason: HomeAssistantMatchReason | null;
  choice: string;
  /** Home Assistant devices chosen for other rows, by id: the PairBasket device each is chosen for. */
  chosenFor: ReadonlyMap<string, string>;
  /** Home Assistant devices other devices are linked to, by id: that device's name. */
  linkedTo: ReadonlyMap<string, string>;
  ticked: boolean;
  onChoose: (haDeviceId: string) => void;
  onTick: (ticked: boolean) => void;
}

/** A PairBasket device, ticked to be linked, with its Home Assistant device picked from a list, likeliest first. */
function PickRow({
  device,
  areaNames,
  haDevices,
  reason,
  choice,
  chosenFor,
  linkedTo,
  ticked,
  onChoose,
  onTick,
}: PickRowProps) {
  const title = deviceTitle(device);
  const areaName = device.areaId ? (areaNames.get(device.areaId) ?? null) : null;
  const ranked = useMemo(() => rankHomeAssistantDevices(device, haDevices, areaName), [device, haDevices, areaName]);
  const details = deviceDetails(device, areaNames);
  return (
    <li className="flex items-start gap-3 px-3 py-2.5">
      <input
        type="checkbox"
        checked={ticked}
        disabled={!choice}
        aria-label={`Link ${title}`}
        onChange={(e) => onTick(e.target.checked)}
        className="accent-brand-600 mt-1"
      />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div>
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{title}</span>
            {reason && <Chip tone="brand">{REASONS[reason]}</Chip>}
            {device.externalSource && device.externalSource !== HOME_ASSISTANT_SOURCE && (
              <Chip tone="amber">Replaces its id from {device.externalSource}</Chip>
            )}
          </span>
          {details && <span className="block text-muted">{details}</span>}
        </div>
        <Select
          size="sm"
          aria-label={`Home Assistant device for ${title}`}
          value={choice}
          onChange={(e) => onChoose(e.target.value)}>
          <option value="">Choose its Home Assistant device…</option>
          {ranked.map((ha) => {
            const takenBy = chosenFor.get(ha.id);
            const linkedName = linkedTo.get(ha.id);
            const chosenElsewhere = takenBy !== undefined && takenBy !== device.id;
            return (
              <option key={ha.id} value={ha.id} disabled={chosenElsewhere || linkedName !== undefined}>
                {haLabel(ha)}
                {linkedName !== undefined
                  ? ` (linked to ${linkedName})`
                  : chosenElsewhere
                    ? ' (chosen for another device)'
                    : ''}
              </option>
            );
          })}
        </Select>
      </div>
    </li>
  );
}

/**
 * The matching screen, under Settings › Integrations › Home Assistant: each device not linked yet,
 * with the Home Assistant device it most likely is ticked, or one to pick by hand; the devices
 * already linked; and Home Assistant's devices no device here is linked to, whose codes aren't
 * saved yet. Nothing is linked until **Link** is pressed.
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
          areaNames={new Map(areas.map((a) => [a.id, a.name]))}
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
  areaNames: ReadonlyMap<string, string>;
  haUrl: string;
  haDevices: HomeAssistantDevice[];
  refreshing: boolean;
  onRefresh: () => void;
  onLinked: () => void;
  onDone: () => void;
}

function MatchList({
  banner,
  devices,
  areaNames,
  haUrl,
  haDevices,
  refreshing,
  onRefresh,
  onLinked,
  onDone,
}: MatchListProps) {
  const link = useLinkHomeAssistant();
  const update = useUpdateDevice();

  // Worked out once per round: the lists below stay put while choices are made.
  const [suggestions] = useState(() => suggestHomeAssistantLinks(devices, haDevices, areaNames));
  const [choices, setChoices] = useState<ReadonlyMap<string, string>>(
    () => new Map([...suggestions].map(([deviceId, s]) => [deviceId, s.haDeviceId]))
  );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(suggestions.keys()));
  const [hidden, setHidden] = useState(readHidden);
  const [showHidden, setShowHidden] = useState(false);

  const haById = useMemo(() => new Map(haDevices.map((ha) => [ha.id, ha])), [haDevices]);
  const linked = devices.filter((d) => d.externalSource === HOME_ASSISTANT_SOURCE);
  const unlinked = devices.filter((d) => d.externalSource !== HOME_ASSISTANT_SOURCE);
  const suggested = unlinked.filter((d) => suggestions.has(d.id));
  const byHand = unlinked.filter((d) => !suggestions.has(d.id));

  const chosenFor = useMemo(() => {
    const map = new Map<string, string>();
    for (const [deviceId, haDeviceId] of choices) if (haDeviceId) map.set(haDeviceId, deviceId);
    return map;
  }, [choices]);
  const linkedTo = useMemo(() => new Map(linked.map((d) => [d.externalId as string, deviceTitle(d)])), [linked]);
  const linkedIds = new Set(linkedTo.keys());
  const missing = haDevices.filter(
    (ha) =>
      !linkedIds.has(ha.id) &&
      !chosenFor.has(ha.id) &&
      ha.manufacturer !== null &&
      !(ha.integration && NO_CODES.has(ha.integration))
  );
  const missingShown = missing.filter((ha) => showHidden || !hidden.has(ha.id));
  const hiddenCount = missing.filter((ha) => hidden.has(ha.id)).length;

  const picked = [...ticked].filter((id) => choices.get(id));

  const choose = (deviceId: string, haDeviceId: string) => {
    setChoices((prev) => new Map(prev).set(deviceId, haDeviceId));
    setTicked((prev) => {
      const next = new Set(prev);
      if (haDeviceId) next.add(deviceId);
      else next.delete(deviceId);
      return next;
    });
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
      const result = await link.mutateAsync(
        picked.map((deviceId) => ({ deviceId, haDeviceId: choices.get(deviceId)! }))
      );
      const notLinked = result.results.length - result.linked;
      banner.setMessage(
        `Linked ${plural(result.linked, 'device')} to Home Assistant.` +
          (notLinked
            ? ` ${plural(notLinked, 'device wasn’t', 'devices weren’t')} linked: another device has its Home Assistant device, or it was deleted.`
            : '')
      );
      onLinked();
    });

  const forget = (device: Device) =>
    banner.runAction('The link couldn’t be forgotten', async () => {
      await update.mutateAsync({ id: device.id, changes: { external: null } });
      banner.setMessage(`${deviceTitle(device)} isn’t linked to Home Assistant anymore.`);
    });

  const pickRow = (device: Device) => (
    <PickRow
      key={device.id}
      device={device}
      areaNames={areaNames}
      haDevices={haDevices}
      // Only while its suggestion is the one chosen.
      reason={
        suggestions.get(device.id)?.haDeviceId === choices.get(device.id)
          ? (suggestions.get(device.id)?.reason ?? null)
          : null
      }
      choice={choices.get(device.id) ?? ''}
      chosenFor={chosenFor}
      linkedTo={linkedTo}
      ticked={ticked.has(device.id) && Boolean(choices.get(device.id))}
      onChoose={(haDeviceId) => choose(device.id, haDeviceId)}
      onTick={(on) => tick(device.id, on)}
    />
  );

  return (
    <div className="space-y-3">
      <p className="text-soft leading-relaxed">
        Home Assistant has {plural(haDevices.length, 'device')}.{' '}
        {unlinked.length === 0
          ? 'Every device here is linked to one of them.'
          : suggested.length
            ? `${plural(suggested.length, 'device here looks', 'devices here look')} like one of them, by serial number, maker and model, or name and area. Check each before linking.`
            : 'None of the devices here clearly matches one of them: pick each by hand.'}{' '}
        <TextButton disabled={refreshing} onClick={onRefresh}>
          {refreshing ? 'Reading…' : 'Read again'}
        </TextButton>
      </p>

      <div className={cx(panelClass, 'max-h-128 overflow-y-auto')}>
        {suggested.length > 0 && (
          <PreviewSection title="Suggested" count={suggested.length}>
            {suggested.map(pickRow)}
          </PreviewSection>
        )}
        {byHand.length > 0 && (
          <PreviewSection title="Pick by hand" count={byHand.length}>
            {byHand.map(pickRow)}
          </PreviewSection>
        )}
        <PreviewSection title="Already linked" count={linked.length} defaultOpen={false}>
          {linked.map((device) => {
            const ha = haById.get(device.externalId!);
            return (
              <li key={device.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2.5">
                <span className="text-sm font-medium">{deviceTitle(device)}</span>
                <span className="text-muted">{ha ? `→ ${haLabel(ha)}` : '→ Not in Home Assistant anymore'}</span>
                <span className="ml-auto flex gap-3">
                  {ha && (
                    <a className={textButtonClass()} href={pageOf(haUrl, ha.id)} target="_blank" rel="noreferrer">
                      Open in Home Assistant
                    </a>
                  )}
                  <TextButton disabled={update.isPending} onClick={() => void forget(device)}>
                    Forget
                  </TextButton>
                </span>
              </li>
            );
          })}
        </PreviewSection>
        <PreviewSection
          title="In Home Assistant, not in PairBasket"
          count={missingShown.length}
          defaultOpen={false}
          action={
            hiddenCount > 0 && (
              <TextButton onClick={() => setShowHidden((s) => !s)}>
                {showHidden ? 'Leave out hidden' : `Show ${hiddenCount} hidden`}
              </TextButton>
            )
          }>
          {missingShown.map((ha) => (
            <li key={ha.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2.5">
              <span className="text-sm font-medium">{ha.name || 'Unnamed device'}</span>
              <span className="text-muted">
                {[ha.area, [ha.manufacturer, ha.model].filter(Boolean).join(' '), ha.integration]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span className="ml-auto flex gap-3">
                <a className={textButtonClass()} href={pageOf(haUrl, ha.id)} target="_blank" rel="noreferrer">
                  Open in Home Assistant
                </a>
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
        </PreviewSection>
      </div>
      {missingShown.length > 0 && (
        <p className="text-muted">
          Devices in Home Assistant with no device here are ones whose codes aren’t saved yet. Scan or type a code to
          add one, then link it.
        </p>
      )}

      <div className="flex gap-2">
        <Button variant="primary" disabled={picked.length === 0 || link.isPending} onClick={() => void runLink()}>
          {link.isPending ? 'Linking…' : picked.length ? `Link ${plural(picked.length, 'device')}` : 'Link'}
        </Button>
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}
