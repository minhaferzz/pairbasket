import { HOME_ASSISTANT_SOURCE, externalIdFor, plural } from '@pairbasket/shared';
import { useState } from 'react';
import { CodeBlock } from '../../CodeBlock.js';
import { useDeviceList, useServerSettings } from '../../../lib/queries.js';
import { SettingsGroup } from '../SettingsGroup.js';
import type { Banner } from '../useBanner.js';
import { HomeAssistantConnectionGroup } from './HomeAssistantConnection.js';
import { HomeAssistantFill } from './HomeAssistantFill.js';
import { HomeAssistantMatch } from './HomeAssistantMatch.js';

/** A Markdown card for a Home Assistant dashboard that opens one device's codes in PairBasket. */
const dashboardCard = (origin: string) => `type: markdown
content: >-
  [Pairing codes](${origin}/#device/homeassistant/{{ device_id('light.pantry') }})`;

/**
 * Settings › Integrations › Home Assistant: the connection, which lets PairBasket read Home
 * Assistant's devices to match them; opening a device's codes from a dashboard, through its link
 * to its Home Assistant device; and showing PairBasket on a dashboard in a frame, which the server
 * allows only for the sites in FRAME_ANCESTORS.
 */
export function HomeAssistantPage({ banner }: { banner: Banner }) {
  const { data: settings = null } = useServerSettings();
  const sites = settings?.frameAncestors ?? [];
  const linked = useDeviceList().filter((d) => externalIdFor(d, HOME_ASSISTANT_SOURCE) !== null).length;
  const connection = settings?.homeAssistant ?? { url: null, hasToken: false, ignored: [] };
  // The matching screen, or Fill blanks, in place of the page.
  const [screen, setScreen] = useState<'match' | 'fill' | null>(null);
  const connected = Boolean(connection.url && connection.hasToken);

  if (screen === 'match' && connected) {
    return <HomeAssistantMatch banner={banner} onDone={() => setScreen(null)} />;
  }
  if (screen === 'fill' && connected) {
    return <HomeAssistantFill banner={banner} onDone={() => setScreen(null)} />;
  }

  return (
    <div className="space-y-4">
      {settings && (
        <HomeAssistantConnectionGroup
          banner={banner}
          status={connection}
          onMatch={() => setScreen('match')}
          onFill={linked > 0 ? () => setScreen('fill') : undefined}
        />
      )}

      <SettingsGroup title="Open a device’s codes from Home Assistant">
        <p className="text-soft leading-relaxed">
          {linked
            ? `${plural(linked, 'device is', 'devices are')} linked to Home Assistant.`
            : 'No devices are linked to Home Assistant yet.'}{' '}
          A linked device’s codes can be opened from a dashboard, to pair it again.
        </p>
        <ol className="list-decimal pl-5 space-y-1.5 text-soft leading-relaxed">
          <li>
            Link each device to its Home Assistant device: all at once with <strong>Match devices</strong> above, once
            connected, or one at a time when you edit a device, under <strong>Linked to</strong>. Without a connection,
            paste the address of the device’s page in Home Assistant there.
          </li>
          <li>
            Add a Markdown card to a dashboard with a link to the device, by one of its entities. This one opens the
            pantry light’s codes:
          </li>
        </ol>
        <CodeBlock label="Dashboard card" code={dashboardCard(window.location.origin)} />
      </SettingsGroup>

      <SettingsGroup title={sites.length ? 'Shown on a dashboard: on' : 'Shown on a dashboard: off'}>
        {sites.length ? (
          <>
            <p className="text-soft">PairBasket can be shown in a frame on:</p>
            <ul className="list-disc pl-5 space-y-0.5">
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
      </SettingsGroup>
    </div>
  );
}
