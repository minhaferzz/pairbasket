import { PROTOCOL_LABELS, deviceTitle, type Device, type PairingCode, type Protocol } from '@pairbasket/shared';
import { Check, ChevronLeft, ChevronRight, Copy, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { copyText } from '../lib/clipboard.js';
import { useAreaList } from '../lib/queries.js';
import { CodeLabel } from './CodeLabel.js';

interface FlipThroughProps {
  /** What the vault shows now (filters and search), or the selection. */
  devices: Device[];
  /** When the Protocols filter is set, only those codes are shown. */
  protocols: string[];
  /** One line on what's included, such as "3 selected" or "Office · Matter". */
  scope: string;
  onClose: () => void;
}

interface Step {
  key: string;
  device: Device;
  code: PairingCode;
}

/**
 * Walks through codes one at a time, full screen, for re-pairing many devices in a row
 * (moving to a new hub, or rebuilding after a reset). Each code is one step, so a device
 * with Matter and HomeKit stickers is two. "Mark paired" only tracks progress for this
 * session; nothing is saved.
 */
export function FlipThrough({ devices, protocols, scope, onClose }: FlipThroughProps) {
  const areas = useAreaList();
  const steps = useMemo<Step[]>(
    () =>
      devices.flatMap((device) =>
        device.codes
          .filter((code) => protocols.length === 0 || protocols.includes(code.protocol))
          .map((code) => ({ key: code.id, device, code }))
      ),
    [devices, protocols]
  );
  const areaName = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const [index, setIndex] = useState(0);
  const [paired, setPaired] = useState<Set<string>>(() => new Set());
  // "Copied" belongs to the card it was copied from: moving on shows the next card without it.
  const [copiedAt, setCopiedAt] = useState<{ index: number; result: 'ok' | 'failed' } | null>(null);
  const copied = copiedAt?.index === index ? copiedAt.result : null;
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // What had focus before it opened, noted while rendering, to give focus back on closing.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));

  const step = steps[Math.min(index, steps.length - 1)];
  const go = useCallback(
    (delta: number) => setIndex((i) => Math.min(steps.length - 1, Math.max(0, i + delta))),
    [steps.length]
  );

  const copy = useCallback(async () => {
    if (!step) return;
    // Z-Wave: the S2 PIN is what a controller asks you to type, as on the device screen.
    const { code } = step;
    const ok = await copyText(code.protocol === 'zwave' && code.decoded ? code.decoded.pin : code.manualCode);
    setCopiedAt({ index, result: ok ? 'ok' : 'failed' });
  }, [step, index]);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopiedAt(null), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  const togglePaired = useCallback(() => {
    if (!step) return;
    setPaired((prev) => {
      const next = new Set(prev);
      if (next.has(step.key)) next.delete(step.key);
      else next.add(step.key);
      return next;
    });
  }, [step]);

  // Focus starts on Close once, not again on every card, and goes back to the opener at the end.
  useEffect(() => {
    closeRef.current?.focus();
    return () => opener?.focus({ preventScroll: true });
  }, [opener]);

  // Reaching the first or last card disables Previous or Next, and the browser drops focus
  // from a disabled button to the page (a moment later, in Chrome): move it to Close instead.
  useEffect(() => {
    const dialog = dialogRef.current;
    const active = document.activeElement;
    if (!dialog) return;
    if (!dialog.contains(active) || (active instanceof HTMLButtonElement && active.disabled)) {
      closeRef.current?.focus();
    }
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        trapTab(e, dialogRef.current);
        return;
      }
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') go(1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(-1);
      else if (e.metaKey || e.ctrlKey || e.altKey) return;
      else if (e.key === 'c' || e.key === 'C') void copy();
      else if (e.key === 'p' || e.key === 'P') togglePaired();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go, copy, togglePaired, onClose]);

  // Keep the screen on while this is open, where the browser allows it.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
      };
    };
    nav.wakeLock
      ?.request('screen')
      .then((l) => (lock = l))
      .catch(() => undefined);
    return () => void lock?.release().catch(() => undefined);
  }, []);

  // Swipe left / right on touch screens.
  const touchX = useRef<number | null>(null);
  const onTouchStart = (e: React.TouchEvent) => (touchX.current = e.touches[0]?.clientX ?? null);
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchX.current;
    touchX.current = null;
    const end = e.changedTouches[0]?.clientX;
    if (start == null || end == null || Math.abs(end - start) < 50) return;
    go(end < start ? 1 : -1);
  };

  const markClass = (paired: boolean) =>
    `rounded-xl font-semibold items-center justify-center gap-1.5 border whitespace-nowrap cursor-pointer ${
      paired
        ? 'border-emerald-400 bg-emerald-400/15 text-emerald-400'
        : 'border-night-600 bg-night-750 text-slate-100 hover:bg-night-650'
    }`;

  const atStart = index === 0;
  const atEnd = index >= steps.length - 1;
  const isPaired = step ? paired.has(step.key) : false;
  const title = step ? deviceTitle(step.device) : '';
  const maker = step ? [step.device.manufacturer, step.device.model].filter(Boolean).join(' · ') : '';
  const area = step?.device.areaId ? areaName.get(step.device.areaId) : undefined;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Flip through codes"
      className="fixed inset-0 z-50 flex flex-col bg-night-950 text-slate-100"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}>
      <div className="flex items-center justify-between gap-3 px-4 sm:px-7 pt-4 pb-2.5">
        <div className="min-w-0">
          <div className="text-sm font-bold tabular-nums">
            {steps.length === 0 ? 'No codes' : `${index + 1} of ${steps.length}`}
            {paired.size > 0 && <span className="font-medium text-emerald-400"> · {paired.size} paired</span>}
          </div>
          <div className="text-[11px] text-slate-400 truncate">{scope}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="w-9 h-9 rounded-lg border border-night-700 bg-night-850 text-slate-400 hover:text-white flex items-center justify-center cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {steps.length > 1 && (
        <div className="flex gap-1 px-4 sm:px-7" aria-hidden="true">
          {steps.map((s, i) => (
            <span
              key={s.key}
              className={`flex-1 h-1 rounded-full ${
                paired.has(s.key) ? 'bg-emerald-400' : i === index ? 'bg-brand-400' : 'bg-night-700'
              }`}
            />
          ))}
        </div>
      )}

      <div className="relative flex-1 min-h-0 overflow-y-auto flex flex-col items-center justify-center gap-4 px-4 py-6">
        {step ? (
          <>
            <CodeLabel key={step.key} code={step.code} size="lg" />
            <div className="flex flex-col items-center gap-1.5 text-center">
              <div className="text-lg sm:text-[22px] font-bold">{title}</div>
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
                {area && (
                  <span className="px-2 py-0.5 rounded-full bg-brand-500/15 text-brand-400 font-semibold">{area}</span>
                )}
                <span className="px-2 py-0.5 rounded-full border border-night-600 text-slate-300 font-semibold">
                  {PROTOCOL_LABELS[step.code.protocol as Protocol]}
                </span>
              </div>
              {maker && <div className="text-xs text-slate-400">{maker}</div>}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void copy()}
                className="h-9 px-3.5 rounded-lg border border-night-600 bg-night-750 hover:bg-night-650 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                {copied === 'ok' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copied === 'ok'
                  ? 'Copied'
                  : copied === 'failed'
                    ? "Couldn't copy"
                    : step.code.protocol === 'zwave'
                      ? 'Copy PIN'
                      : 'Copy code'}
              </button>
              {/* On a phone this lives in the bottom bar, within thumb reach. */}
              <button
                type="button"
                onClick={togglePaired}
                aria-pressed={isPaired}
                className={`hidden sm:inline-flex h-9 px-3.5 text-xs rounded-lg! ${markClass(isPaired)}`}>
                <Check className="w-3.5 h-3.5" />
                {isPaired ? 'Paired' : 'Mark paired'}
              </button>
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-400">No codes match the current filter.</p>
        )}

        {steps.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(-1)}
              disabled={atStart}
              aria-label="Previous code"
              className="hidden sm:flex absolute left-7 top-1/2 -translate-y-1/2 w-14 h-14 rounded-full border border-night-600 bg-night-750 hover:bg-night-650 items-center justify-center disabled:opacity-30 cursor-pointer disabled:cursor-default">
              <ChevronLeft className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              disabled={atEnd}
              aria-label="Next code"
              className="hidden sm:flex absolute right-7 top-1/2 -translate-y-1/2 w-14 h-14 rounded-full bg-brand-600 hover:bg-brand-700 items-center justify-center disabled:opacity-30 cursor-pointer disabled:cursor-default">
              <ChevronRight className="w-6 h-6" />
            </button>
          </>
        )}
      </div>

      {step && (
        <div className="sm:hidden grid grid-cols-[3rem_1fr_3rem] gap-2.5 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={atStart}
            aria-label="Previous code"
            className="h-12 rounded-xl border border-night-600 bg-night-750 flex items-center justify-center disabled:opacity-35">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={togglePaired}
            aria-pressed={isPaired}
            className={`flex h-12 text-sm ${markClass(isPaired)}`}>
            <Check className="w-4 h-4" />
            {isPaired ? 'Paired' : 'Mark paired'}
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={atEnd}
            aria-label="Next code"
            className="h-12 rounded-xl bg-brand-600 text-white flex items-center justify-center disabled:opacity-35">
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      )}
      <p className="hidden sm:block pb-5 text-center text-[11.5px] text-slate-500">
        ← → to move · C copies the code · P marks it paired · Esc to close
      </p>
    </div>
  );
}

/** Keeps Tab inside the full-screen view: past the last control it wraps to the first, and back. */
function trapTab(e: KeyboardEvent, container: HTMLElement | null) {
  if (!container) return;
  const focusable = [
    ...container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ),
  ];
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !container.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !container.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}
