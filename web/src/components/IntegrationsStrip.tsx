import {
  homeAssistantSummary,
  homeAssistantSummaryParts,
  type Area,
  type Device,
  type HomeAssistantSummary,
} from '@pairbasket/shared';
import { House, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useHomeAssistantDevices, useHomeAssistantIgnored, useServerSettings } from '../lib/queries.js';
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

/** The Home Assistant row from its summary: the same words as the phone's strip. */
function homeAssistantStripItem(summary: HomeAssistantSummary): IntegrationStripItem {
  const { text, attention, hasAction } = homeAssistantSummaryParts(summary);
  return {
    key: 'home-assistant',
    label: 'Home Assistant',
    icon: <House className="size-4 text-slate-400" />,
    summary: text,
    attention,
    actionLabel: hasAction ? 'Match & sync' : 'Sync',
    subpage: 'sync',
  };
}

/**
 * Computes the Home Assistant status row for the Dashboard's Integrations home base.
 * Returns null when Home Assistant isn't connected; falls back gracefully to local linked
 * counts if HA's cache hasn't loaded or is temporarily unreachable.
 */
function useHomeAssistantStripItem(devices: Device[], areas: Area[]): IntegrationStripItem | null {
  const { data: settings } = useServerSettings();
  const haUrl = settings?.homeAssistant?.url ?? null;
  const connected = Boolean(haUrl && settings?.homeAssistant?.hasToken);
  const ignored = useHomeAssistantIgnored();
  const haQuery = useHomeAssistantDevices({ enabled: connected });

  return useMemo(() => {
    if (!connected) return null;
    return homeAssistantStripItem(homeAssistantSummary(devices, haQuery.data?.devices ?? null, areas, ignored));
  }, [connected, devices, areas, haQuery.data, ignored]);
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
  const items = [haItem].filter((x): x is IntegrationStripItem => x !== null);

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
