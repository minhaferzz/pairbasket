import { ChevronDown } from 'lucide-react';
import type { ButtonHTMLAttributes, SelectHTMLAttributes } from 'react';

/** The colour a toolbar control takes when it's on. */
export type ToolbarTone = 'brand' | 'amber';

/**
 * The look of a control in the device list's toolbar (filter chips, the filter menus, Sort,
 * Select), defined once so they all match, focus ring included (the app's green ring, as for
 * every button).
 */
export function toolbarControl({ active = false, tone = 'brand' }: { active?: boolean; tone?: ToolbarTone } = {}) {
  const on =
    tone === 'amber'
      ? 'bg-amber-500/15 border-amber-500 text-amber-600 dark:text-amber-400'
      : 'bg-brand-500/15 border-brand-500 text-brand-600 dark:text-brand-400';
  const off =
    'bg-white dark:bg-night-850 border-slate-200 dark:border-night-700 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-night-600';
  return `shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${active ? on : off}`;
}

interface ToolbarButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Shown as on (green, or amber with `tone`). */
  active?: boolean;
  tone?: ToolbarTone;
  /** For an on/off chip: announced as pressed or not. Leave out for a button that opens something. */
  pressed?: boolean;
}

/** A button in the toolbar: a filter chip (with `pressed`), or one that opens a sheet or mode. */
export function ToolbarButton({
  active,
  tone,
  pressed,
  className = '',
  type = 'button',
  ...props
}: ToolbarButtonProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      className={`${toolbarControl({ active: active ?? pressed, tone })} ${className}`}
      {...props}
    />
  );
}

/** A native select in the toolbar (Sort), looking like the other toolbar controls. */
export function ToolbarSelect({ className = '', children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative shrink-0">
      <select {...props} className={`${toolbarControl()} appearance-none pr-7 ${className}`}>
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
      />
    </div>
  );
}
