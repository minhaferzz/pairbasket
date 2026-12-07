import type { Area, Device } from '@pairbasket/shared';
import { Bell, House, Waves } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cx } from '../lib/cx.js';
import { useHomeAssistantStats } from '../lib/homeAssistantStats.js';
import { useZWaveJsServerStats } from '../lib/zwaveJsServerStats.js';
import { Button } from './Button.js';
import { popoverClass } from './Card.js';
import type { IntegrationKey } from './settings/integrations/catalog.js';

export interface NotificationItem {
  key: IntegrationKey;
  label: string;
  icon: ReactNode;
  summary: string | null;
  attention?: string | null;
  actionLabel: string;
  subpage?: string;
}

function useHomeAssistantNotification(devices: Device[], areas: Area[]): NotificationItem | null {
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

function useZWaveJsServerNotification(): NotificationItem | null {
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
 * Compact header bell button with a status dot when any connected integration has pending work
 * or a problem. Clicking opens a popover with direct actions; hidden when there's nothing to do.
 */
export function NotificationsMenu({
  devices,
  areas,
  onOpen,
}: {
  devices: Device[];
  areas: Area[];
  onOpen: (key: IntegrationKey, subpage?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const haItem = useHomeAssistantNotification(devices, areas);
  const zwaveItem = useZWaveJsServerNotification();
  const items = [haItem, zwaveItem].filter((x): x is NotificationItem => x !== null);
  const hasAttention = items.some((i) => Boolean(i.attention));

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      ref.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]')?.focus();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Notifications (${items.length})`}
        title="Notifications"
        className={cx(
          'relative cursor-pointer rounded-lg border p-2 hover:opacity-90',
          open
            ? 'border-brand-500 bg-brand-500/15 text-brand-600 dark:text-brand-400'
            : 'border-line-strong bg-raised hover:bg-raised-hover'
        )}>
        <Bell className="size-4" />
        <span
          aria-hidden="true"
          className={cx(
            'absolute top-1.5 right-1.5 size-2 rounded-full ring-2 ring-surface',
            hasAttention ? 'bg-amber-500' : 'bg-brand-500'
          )}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className={cx(
            popoverClass,
            'absolute right-0 z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] divide-y divide-line overflow-hidden sm:w-96'
          )}>
          <div className="flex items-center justify-between px-3.5 py-2 text-xs font-semibold text-control">
            <span>Notifications</span>
            <span className="font-normal text-muted tabular-nums">{items.length}</span>
          </div>
          {items.map((item) => (
            <div key={item.key} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <span aria-hidden="true" className="mt-0.5 shrink-0">
                  {item.icon}
                </span>
                <div className="min-w-0">
                  <div className="font-semibold text-control">{item.label}</div>
                  {item.summary && <div className="text-muted tabular-nums">{item.summary}</div>}
                  {item.attention && (
                    <div className="font-medium text-amber-700 dark:text-amber-400">{item.attention}</div>
                  )}
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                className="shrink-0 py-1!"
                onClick={() => {
                  setOpen(false);
                  onOpen(item.key, item.subpage);
                }}>
                {item.actionLabel}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
