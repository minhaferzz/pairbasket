import { plural, type Area, type Device } from '@pairbasket/shared';
import { House, Waves, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useHomeAssistantStats } from '../lib/homeAssistantStats.js';
import { useServerSettings, useZWaveJsServerSummary } from '../lib/queries.js';
import { cx } from '../lib/cx.js';
import { Button } from './Button.js';
import { cardClass } from './Card.js';
import type { IntegrationKey } from './settings/integrations/catalog.js';

export interface IntegrationStripItem {
  key: IntegrationKey;
  label: string;
  icon: ReactNode;
  summary: string;
  attention?: string | null;
  actionLabel: string;
  subpage?: string;
}

/**
 * Computes the Home Assistant status row for the Dashboard's Integrations home base.
 * Returns null when Home Assistant isn't connected; falls back gracefully to local linked
 * counts if HA's cache hasn't loaded or is temporarily unreachable.
 */
function useHomeAssistantStripItem(devices: Device[], areas: Area[]): IntegrationStripItem | null {
  const { connected, parts } = useHomeAssistantStats(devices, areas);

  return useMemo(() => {
    if (!connected) return null;
    return {
      key: 'home-assistant',
      label: 'Home Assistant',
      icon: <House className="size-4 text-slate-400" />,
      summary: parts.text,
      attention: parts.attention,
      actionLabel: parts.hasAction ? 'Match & sync' : 'Sync',
      subpage: 'sync',
    };
  }, [connected, parts]);
}

/**
 * The Z-Wave JS UI row, once a WS Server address is saved: how many SmartStart entries are new,
 * from the server's saved copy of the list. Import opens the page and reads the list at once.
 */
function useZWaveJsServerStripItem(): IntegrationStripItem | null {
  const { data: settings } = useServerSettings();
  const connected = Boolean(settings?.zwaveJsServer?.url);
  const summary = useZWaveJsServerSummary({ enabled: connected }).data;

  return useMemo(() => {
    if (!connected) return null;
    const fresh = summary?.newEntries ?? null;
    return {
      key: 'zwave-js-ui',
      label: 'Z-Wave JS UI',
      icon: <Waves className="size-4 text-slate-400" />,
      summary: !summary
        ? 'Connected'
        : fresh === null
          ? 'Couldn’t read the SmartStart list'
          : fresh === 0
            ? 'Nothing new to import'
            : `${plural(fresh, 'new SmartStart entry', 'new SmartStart entries')}`,
      actionLabel: fresh ? 'Import' : 'Open',
      subpage: fresh ? 'read' : undefined,
    };
  }, [connected, summary]);
}

/**
 * Compact Dashboard card surfacing connected smart-home integrations above the device grid.
 * Hidden completely when no live integration is connected or when dismissed for the session.
 */
export function IntegrationsStrip({
  devices,
  areas,
  onOpen,
}: {
  devices: Device[];
  areas: Area[];
  onOpen: (key: IntegrationKey, subpage?: string) => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const haItem = useHomeAssistantStripItem(devices, areas);
  const zwaveItem = useZWaveJsServerStripItem();
  const items = [haItem, zwaveItem].filter((x): x is IntegrationStripItem => x !== null);

  if (dismissed || items.length === 0) return null;

  return (
    <section aria-label="Connected integrations" className={cx(cardClass, 'divide-y divide-line')}>
      {items.map((item, idx) => (
        <div key={item.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 text-xs">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span aria-hidden="true" className="shrink-0">
              {item.icon}
            </span>
            <p className="min-w-0 truncate text-muted tabular-nums">
              <strong className="font-semibold text-control">{item.label}</strong>
              <span className="mx-1.5">·</span>
              <span>{item.summary}</span>
              {item.attention && (
                <>
                  <span className="mx-1.5">·</span>
                  <span className="font-medium text-amber-700 dark:text-amber-400">{item.attention}</span>
                </>
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => onOpen(item.key, item.subpage)}>
              {item.actionLabel}
            </Button>
            {idx === 0 && (
              <button
                type="button"
                onClick={() => setDismissed(true)}
                aria-label="Dismiss integrations summary"
                className="cursor-pointer rounded p-1 text-muted transition-colors hover:text-control">
                <X aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}
