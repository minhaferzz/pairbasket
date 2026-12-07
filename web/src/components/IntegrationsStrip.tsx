import type { Area, Device } from '@pairbasket/shared';
import { House, Waves, X } from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useHomeAssistantStats } from '../lib/homeAssistantStats.js';
import { useZWaveJsServerStats } from '../lib/zwaveJsServerStats.js';
import { cx } from '../lib/cx.js';
import { Button } from './Button.js';
import { cardClass } from './Card.js';
import type { IntegrationKey } from './settings/integrations/catalog.js';

export interface IntegrationStripItem {
  key: IntegrationKey;
  label: string;
  icon: ReactNode;
  /** What there is, when there's anything besides `attention`. */
  summary: string | null;
  attention?: string | null;
  actionLabel: string;
  subpage?: string;
}

/**
 * Computes the Home Assistant status row for the Dashboard's Integrations home base.
 * Returns null when Home Assistant isn't connected or there's nothing left to do (all devices
 * linked, no suggestions, no unlinked Z-Wave SmartStart codes, and nothing needing repair).
 */
function useHomeAssistantStripItem(devices: Device[], areas: Area[]): IntegrationStripItem | null {
  const { connected, parts } = useHomeAssistantStats(devices, areas);

  return useMemo(() => {
    if (!connected || !parts.hasAction) return null;
    return {
      key: 'home-assistant',
      label: 'Home Assistant',
      icon: <House className="size-4 text-slate-400" />,
      summary: parts.text,
      attention: parts.attention,
      actionLabel: 'Match & sync',
      subpage: 'sync',
    };
  }, [connected, parts]);
}

/**
 * The Z-Wave JS UI row, only when there's something to do: SmartStart entries an import would
 * add or bring back from Trash, from the server's saved copy of the list, or the last read of the
 * list failing (the WS Server turned off, Z-Wave JS UI down or moved), which the user has to fix
 * before new entries can show. With nothing new and nothing wrong, there's no row. Its button
 * opens the page and reads the list at once: the page then says what's wrong, and how to fix it.
 */
function useZWaveJsServerStripItem(): IntegrationStripItem | null {
  const { connected, fresh, summaryText, attention } = useZWaveJsServerStats();

  return useMemo(() => {
    if (!connected || (fresh <= 0 && !attention)) return null;
    return {
      key: 'zwave-js-ui',
      label: 'Z-Wave JS UI',
      icon: <Waves className="size-4 text-slate-400" />,
      summary: summaryText,
      attention,
      actionLabel: attention ? 'Check' : 'Import',
      subpage: 'read',
    };
  }, [connected, fresh, summaryText, attention]);
}

/**
 * Compact Dashboard card surfacing connected smart-home integrations above the device grid.
 * Shows only what needs a look or an action; hidden completely when no row has anything to show,
 * or when dismissed for the session.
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

  const multi = items.length > 1;
  const dismissButton = (
    <button
      type="button"
      onClick={() => setDismissed(true)}
      aria-label="Dismiss integrations summary"
      className="cursor-pointer rounded p-1 text-muted transition-colors hover:text-control">
      <X aria-hidden="true" className="size-3.5" />
    </button>
  );

  return (
    <section aria-label="Connected integrations" className={cx(cardClass, 'divide-y divide-line overflow-hidden')}>
      {multi && (
        <div className="flex items-center justify-between px-4 py-1 text-[11px] font-medium text-muted">
          <span>Integrations</span>
          {dismissButton}
        </div>
      )}
      {items.map((item) => (
        <div
          key={item.key}
          className={cx(
            'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 text-xs',
            multi ? 'py-2' : 'py-2.5'
          )}>
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span aria-hidden="true" className="shrink-0">
              {item.icon}
            </span>
            <p className="min-w-0 truncate text-muted tabular-nums">
              <strong className="font-semibold text-control">{item.label}</strong>
              {[
                item.summary && <span key="summary">{item.summary}</span>,
                item.attention && (
                  <span key="attention" className="font-medium text-amber-700 dark:text-amber-400">
                    {item.attention}
                  </span>
                ),
              ]
                .filter(Boolean)
                .map((part, i) => (
                  <Fragment key={i}>
                    <span className="mx-1.5">·</span>
                    {part}
                  </Fragment>
                ))}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              className={multi ? 'min-w-28 py-1!' : undefined}
              onClick={() => onOpen(item.key, item.subpage)}>
              {item.actionLabel}
            </Button>
            {!multi && dismissButton}
          </div>
        </div>
      ))}
    </section>
  );
}
