import type { Category, Device, Area } from '@pairbasket/shared';
import { Check } from 'lucide-react';
import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { PROTOCOL_BADGE, PROTOCOL_LABELS, PROTOCOL_MONOGRAM, deviceProtocols, typedCode } from '../lib/codes.js';
import { QrDisplay } from './QrDisplay.js';

/**
 * Stands in for the QR thumbnail when no code has a QR: the primary code's protocol mark
 * (MT, HK, ZW), since the code itself is a typed one.
 */
function CodeOnlyMark({ device, className }: { device: Pick<Device, 'codes'>; className: string }) {
  const protocol = device.codes[0]?.protocol ?? 'matter';
  return (
    <div
      role="img"
      aria-label={`${PROTOCOL_LABELS[protocol]} code, no QR`}
      className={`${className} flex items-center justify-center font-bold rounded ${PROTOCOL_BADGE[protocol]}`}
    >
      {PROTOCOL_MONOGRAM[protocol]}
    </div>
  );
}

/** One badge per protocol the device has a code for. */
export function ProtocolBadges({ device }: { device: Pick<Device, 'codes'> }) {
  return (
    <span className="inline-flex items-center gap-1">
      {deviceProtocols(device).map((p) => (
        <span
          key={p}
          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${PROTOCOL_BADGE[p]}`}
        >
          {PROTOCOL_LABELS[p]}
        </span>
      ))}
    </span>
  );
}

/** Which keys were held when a card was clicked or activated from the keyboard. */
export interface CardModifiers {
  /** Shift: select a range. */
  range: boolean;
  /** Cmd on a Mac, Ctrl elsewhere: start or add to a selection. */
  toggle: boolean;
}

/** How long a touch must be held to count as a long-press, as in iOS and Android. */
export const LONG_PRESS_MS = 500;
/** A finger that moves further than this is scrolling, not pressing. */
const LONG_PRESS_SLOP_PX = 10;

interface DeviceCardProps {
  device: Device;
  area?: Area;
  category?: Category;
  selectMode?: boolean;
  selected?: boolean;
  /** A click, tap, Enter or Space. */
  onActivate: (device: Device, modifiers: CardModifiers) => void;
  /** A touch held for LONG_PRESS_MS: starts selecting. The click that follows is swallowed. */
  onLongPress?: (device: Device) => void;
}

/**
 * Long-press on touch screens. Mouse and pen presses are ignored, so desktop keeps plain
 * clicks (it has Cmd/Ctrl-click instead). Returns pointer handlers for the card, and
 * whether the next click should be ignored because it ended a long-press.
 */
function useLongPress(onLongPress: (() => void) | undefined) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };

  useEffect(() => cancel, []);

  const handlers = onLongPress
    ? {
        onPointerDown: (e: ReactPointerEvent) => {
          fired.current = false;
          if (e.pointerType !== 'touch') return;
          start.current = { x: e.clientX, y: e.clientY };
          timer.current = setTimeout(() => {
            fired.current = true;
            timer.current = null;
            navigator.vibrate?.(10);
            onLongPress();
          }, LONG_PRESS_MS);
        },
        onPointerMove: (e: ReactPointerEvent) => {
          if (!start.current) return;
          const moved = Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y);
          if (moved > LONG_PRESS_SLOP_PX) cancel();
        },
        onPointerUp: cancel,
        onPointerCancel: cancel,
        onPointerLeave: cancel,
        // The browser's own long-press menu would cover the selection.
        onContextMenu: (e: ReactMouseEvent) => {
          if (fired.current || timer.current) e.preventDefault();
        },
      }
    : {};

  /** True once for the click that ends a long-press. */
  const consumeFired = () => {
    const was = fired.current;
    fired.current = false;
    return was;
  };

  return { handlers, consumeFired };
}

export function DeviceCard({
  device,
  area,
  category,
  selectMode = false,
  selected = false,
  onActivate,
  onLongPress,
}: DeviceCardProps) {
  const longPress = useLongPress(onLongPress ? () => onLongPress(device) : undefined);
  const missing: string[] = [];
  if (!device.name?.trim()) missing.push('name');
  if (!device.areaId) missing.push('area');
  if (!device.categoryId) missing.push('category');
  const missingLabel = missing.length > 0 ? `Missing ${missing.join(' · ')}` : null;

  const statusLabel =
    device.status === 'storage' ? 'In storage' : device.status === 'retired' ? 'Retired' : null;

  const displayTitle = device.name || device.model || device.manufacturer || 'Unnamed device';
  const primary = device.codes[0];
  // The thumbnail is the first code with a QR; the text is the primary code as typed.
  const qrPayload = device.codes.find((c) => c.qrPayload)?.qrPayload ?? null;
  const codeText = primary
    ? primary.protocol === 'zwave'
      ? `PIN ${typedCode(primary)}`
      : primary.manualCode
    : null;
  const subtitle = [device.manufacturer, device.name ? device.model : null]
    .filter(Boolean)
    .join(' · ');

  const selectionBox = selectMode ? (
    <span
      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
        selected
          ? 'bg-brand-600 border-brand-600 text-white'
          : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-night-800'
      }`}
    >
      {selected && <Check className="w-3.5 h-3.5" />}
    </span>
  ) : null;


  const cardBorderClass = selected
    ? 'border-brand-500 ring-1 ring-brand-500/40'
    : 'border-slate-200 dark:border-night-700 hover:border-brand-500';

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selectMode ? selected : undefined}
      {...longPress.handlers}
      onClick={(e) => {
        if (longPress.consumeFired()) return;
        // Shift-click would otherwise also select the page's text between the two cards.
        if (e.shiftKey) window.getSelection()?.removeAllRanges();
        onActivate(device, { range: e.shiftKey, toggle: e.metaKey || e.ctrlKey });
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onActivate(device, { range: e.shiftKey, toggle: e.metaKey || e.ctrlKey });
        }
      }}
      style={{ WebkitTouchCallout: 'none' }}
      className={`w-full text-left bg-white dark:bg-night-850 border ${cardBorderClass} rounded-2xl p-4 flex flex-col justify-between gap-3 transition-colors cursor-pointer pointer-coarse:select-none ${
        device.status === 'retired' ? 'opacity-70' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 mb-1">
            {selectionBox}
            {area && (
              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 dark:bg-night-800 text-slate-600 dark:text-slate-300">
                {area.name}
              </span>
            )}
            {category && (
              <span className="text-xs text-slate-500 dark:text-slate-400">· {category.name}</span>
            )}
            {missingLabel && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
                {missingLabel}
              </span>
            )}
            {statusLabel && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-200 dark:bg-night-800 text-slate-600 dark:text-slate-300">
                {statusLabel}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <div className="font-semibold text-sm truncate">{displayTitle}</div>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {subtitle || (primary ? `${PROTOCOL_LABELS[primary.protocol]} device` : 'Device')}
          </div>
        </div>
        <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-1">
          {qrPayload ? (
            <QrDisplay value={qrPayload} size={46} />
          ) : (
            <CodeOnlyMark device={device} className="w-11 h-11 text-xs" />
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="font-mono text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-night-800 border border-slate-200 dark:border-night-700 flex items-center justify-between">
          <span>{codeText}</span>
          <ProtocolBadges device={device} />
        </div>
        {device.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {device.tags.map((t) => (
              <span
                key={t.id}
                className="px-2 py-0.5 rounded-md text-xs bg-slate-100 dark:bg-night-800 text-slate-600 dark:text-slate-300"
              >
                {t.name}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
