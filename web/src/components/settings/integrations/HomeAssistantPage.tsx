import { HOME_ASSISTANT_SOURCE, externalIdFor, plural } from '@pairbasket/shared';
import { ChevronDown } from 'lucide-react';
import { cx } from '../../../lib/cx.js';
import { useHomeAssistantStats } from '../../../lib/homeAssistantStats.js';
import { useDeviceList, useServerSettings } from '../../../lib/queries.js';
import { Button } from '../../Button.js';
import { cardClass } from '../../Card.js';
import { Chip } from '../../Chip.js';
import { CodeBlock } from '../../CodeBlock.js';
import { SettingsGroup } from '../SettingsGroup.js';
import type { Banner } from '../useBanner.js';
import { HomeAssistantConnectionGroup } from './HomeAssistantConnection.js';
import { HomeAssistantMatch } from './HomeAssistantMatch.js';

/** A Markdown card for a Home Assistant dashboard that opens one device's codes in PairBasket. */
const dashboardCard = (origin: string) => `type: markdown
content: >-
  [Pairing codes](${origin}/#device/homeassistant/{{ device_id('light.pantry') }})`;

/**
 * Settings › Integrations › Home Assistant: a clean hub with Connection admin, link progress
 * and entry into the Match & sync workspace, and collapsible setup guides for opening codes
 * from a dashboard or embedding PairBasket via FRAME_ANCESTORS.
 */
export function HomeAssistantPage({
  banner,
  subpage = null,
  onSubpage,
}: {
  banner: Banner;
  subpage?: string | null;
  onSubpage: (subpage: 'sync' | null) => void;
}) {
  const { data: settings = null } = useServerSettings();
  const sites = settings?.frameAncestors ?? [];
  const devices = useDeviceList();
  const total = devices.length;
  const linked = devices.filter((d) => externalIdFor(d, HOME_ASSISTANT_SOURCE) !== null).length;
  const left = total - linked;
  const connection = settings?.homeAssistant ?? { url: null, hasToken: false, ignored: [] };
  const connected = Boolean(connection.url && connection.hasToken);
  const { haLoaded, summary, parts } = useHomeAssistantStats(devices);
  const hubItems = [
    summary.suggested ? `${summary.suggested} suggested` : null,
    summary.zwaveCodes ? plural(summary.zwaveCodes, 'Z-Wave code') : null,
  ].filter(Boolean);

  if (subpage === 'sync' && connected) {
    return <HomeAssistantMatch banner={banner} onDone={() => onSubpage(null)} />;
  }

  return (
    <div className="space-y-4">
      {settings && <HomeAssistantConnectionGroup banner={banner} status={connection} />}

      <SettingsGroup
        title="Devices"
        action={
          <span className="text-muted tabular-nums">
            <strong className="font-semibold text-control">{linked}</strong> of {plural(total, 'device')} linked
          </span>
        }>
        <div
          role="progressbar"
          aria-label="Devices linked to Home Assistant"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={linked}
          className="h-1.5 overflow-hidden rounded-full bg-line">
          <div
            className="h-full rounded-full bg-brand-500 transition-[width] duration-500"
            style={{ width: `${total ? (linked / total) * 100 : 0}%` }}
          />
        </div>
        <p className="text-soft leading-relaxed">
          {linked === 0
            ? 'No devices are linked to Home Assistant yet.'
            : left === 0
              ? 'Every device here is linked to Home Assistant.'
              : `${plural(left, 'device')} left to link.`}{' '}
          {connected
            ? 'Open the workspace to match devices, import Z-Wave SmartStart codes, or fill blank details.'
            : 'Connect above to match devices, import Z-Wave SmartStart codes, or fill blank details.'}
        </p>
        {connected && haLoaded && (hubItems.length > 0 || parts.attention) && (
          <p className="text-muted tabular-nums">
            {hubItems.join(' · ')}
            {hubItems.length > 0 && parts.attention ? ' · ' : null}
            {parts.attention && (
              <span className="font-medium text-amber-700 dark:text-amber-400">{parts.attention}</span>
            )}
          </p>
        )}
        {connected && (
          <div>
            <Button variant="primary" onClick={() => onSubpage('sync')}>
              Match &amp; sync devices
            </Button>
          </div>
        )}
      </SettingsGroup>

      <section className={cx(cardClass, 'overflow-hidden divide-y divide-line')}>
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <h4 className="text-sm font-semibold">Use PairBasket in Home Assistant</h4>
          <span className="text-muted">Optional setup</span>
        </div>

        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 select-none [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">
              <span className="block font-medium text-control">Dashboard link card</span>
              <span className="block text-muted">Open a linked device’s codes from a Markdown card</span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="space-y-3 px-4 pb-4">
            <ol className="list-decimal space-y-1.5 pl-5 text-soft leading-relaxed">
              <li>
                Link each device to its Home Assistant device: all at once from{' '}
                <strong>Match &amp; sync devices</strong> above, once connected, or one at a time when you edit a
                device, under <strong>Linked to</strong>.
              </li>
              <li>
                Add a Markdown card to a dashboard with a link to the device, by one of its entities. This one opens the
                pantry light’s codes:
              </li>
            </ol>
            <CodeBlock label="Dashboard card" code={dashboardCard(window.location.origin)} />
          </div>
        </details>

        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 select-none [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2 font-medium text-control">
                <span>Embed on a dashboard</span>
                <Chip tone={sites.length ? 'brand' : 'neutral'}>{sites.length ? 'On' : 'Off'}</Chip>
              </span>
              <span className="block text-muted">Show PairBasket in a Webpage card using FRAME_ANCESTORS</span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="space-y-2 px-4 pb-4">
            {sites.length ? (
              <>
                <p className="text-soft">PairBasket can be shown in a frame on:</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {sites.map((site) => (
                    <li key={site} className="font-mono">
                      {site}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-soft">PairBasket can’t be shown in a frame on another site yet.</p>
            )}
            <p className="text-muted leading-relaxed">
              To show it on a dashboard, set FRAME_ANCESTORS on the container to your Home Assistant address, such as{' '}
              <span className="font-mono">http://homeassistant.local:8123</span>, then add a Webpage card that points at
              PairBasket.
            </p>
          </div>
        </details>
      </section>
    </div>
  );
}
