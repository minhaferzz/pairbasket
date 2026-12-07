import { Chip } from '../Chip.js';
import { cardClass } from '../Card.js';
import { NavRow } from '../NavRow.js';
import { cx } from '../../lib/cx.js';
import { useHomeAssistantStats } from '../../lib/homeAssistantStats.js';
import { useServerSettings } from '../../lib/queries.js';
import { useZWaveJsServerStats } from '../../lib/zwaveJsServerStats.js';
import { INTEGRATION_GROUPS, INTEGRATIONS, type IntegrationKey } from './integrations/catalog.js';
import { HomeAssistantPage } from './integrations/HomeAssistantPage.js';
import { MatterLookupPage } from './integrations/MatterLookupPage.js';
import { ScriptsPage } from './integrations/ScriptsPage.js';
import { ZWaveJsUiPage } from './integrations/ZWaveJsUiPage.js';
import type { Banner } from './useBanner.js';

interface IntegrationsSectionProps {
  banner: Banner;
  /** The integration on show, or null for the list. */
  page: IntegrationKey | null;
  /** A subpage within an integration (such as Home Assistant's sync screen). */
  subpage?: string | null;
  /** Opens an integration's page or subpage. */
  onOpen: (page: IntegrationKey, subpage?: string, options?: { replace?: boolean }) => void;
}

/**
 * Settings › Integrations: a list of the other smart-home tools PairBasket works with, each
 * opening a page of its own, so working in one never crowds the others.
 */
export function IntegrationsSection({ banner, page, subpage = null, onOpen }: IntegrationsSectionProps) {
  const { data: settings = null } = useServerSettings();
  const { haLoaded, summary: haSummary, parts: haParts } = useHomeAssistantStats();
  const zwaveStats = useZWaveJsServerStats();

  if (page === 'zwave-js-ui')
    return (
      <ZWaveJsUiPage
        banner={banner}
        onOpenHomeAssistant={() => onOpen('home-assistant')}
        readNow={subpage === 'read'}
        onReadStarted={() => onOpen('zwave-js-ui', undefined, { replace: true })}
      />
    );
  if (page === 'matter-lookup') return <MatterLookupPage banner={banner} />;
  if (page === 'home-assistant') {
    return (
      <HomeAssistantPage
        banner={banner}
        subpage={subpage}
        onSubpage={(next) => onOpen('home-assistant', next ?? undefined)}
      />
    );
  }
  if (page === 'scripts') return <ScriptsPage banner={banner} />;

  /** On or Off for an integration that's set on the server; nothing for one that's just a tool. */
  const status = (key: IntegrationKey): boolean | null => {
    if (!settings) return null;
    if (key === 'matter-lookup') return settings.dclLookupEnabled;
    // On once connected; the file import needs nothing set, so there's no Off.
    if (key === 'zwave-js-ui') return settings.zwaveJsServer?.url ? true : null;
    // Connected, or allowed to show PairBasket on a dashboard.
    if (key === 'home-assistant')
      return (
        Boolean(settings.homeAssistant?.url && settings.homeAssistant.hasToken) || settings.frameAncestors.length > 0
      );
    return null;
  };

  return (
    <div className="space-y-4">
      {INTEGRATION_GROUPS.map((group) => (
        <section key={group.key} className={cx(cardClass, 'overflow-hidden divide-y divide-line')}>
          <div className="px-4 py-3">
            <h4 className="text-sm font-semibold">{group.title}</h4>
          </div>
          <ul className="divide-y divide-line">
            {INTEGRATIONS.filter((i) => i.group === group.key).map((i) => {
              const on = status(i.key);
              const haWork = Boolean(haSummary.suggested || haSummary.zwaveCodes || haSummary.needsRepair);
              const description =
                i.key === 'home-assistant' && haLoaded && haWork
                  ? haParts.text
                  : i.key === 'zwave-js-ui' && zwaveStats.connected && zwaveStats.summaryText
                    ? zwaveStats.summaryText
                    : i.summary;
              const attentionText =
                i.key === 'home-assistant' && haLoaded
                  ? haParts.attention
                  : i.key === 'zwave-js-ui' && zwaveStats.connected
                    ? zwaveStats.attention
                    : null;
              const attentionChip = attentionText ? <Chip tone="amber">{attentionText}</Chip> : null;
              return (
                <NavRow
                  key={i.key}
                  icon={i.icon}
                  title={i.label}
                  description={description}
                  trailing={
                    on === null ? null : (
                      <div className="flex shrink-0 items-center gap-1.5">
                        {attentionChip}
                        <Chip tone={on ? 'brand' : 'neutral'}>{on ? 'On' : 'Off'}</Chip>
                      </div>
                    )
                  }
                  onClick={() => onOpen(i.key)}
                />
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
