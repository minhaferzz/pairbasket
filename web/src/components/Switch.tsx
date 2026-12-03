import { cx } from '../lib/cx.js';

type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** The id of text that explains it further, read after its name. */
  describedBy?: string;
  /** Layout only, such as a margin to line it up with its label. */
  className?: string;
} & (
  | {
      /** Read by screen readers when the visible label beside it isn't tied to it. */
      label: string;
      labelledBy?: never;
    }
  | {
      /** The id of the visible label that names it. */
      labelledBy: string;
      label?: never;
    }
);

/** An on/off switch, for a setting that takes effect at once (no Save). */
export function Switch({ checked, onChange, label, labelledBy, describedBy, disabled, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default',
        checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-night-600',
        className
      )}>
      <span
        aria-hidden="true"
        className={cx(
          'absolute left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-5' : 'translate-x-0'
        )}
      />
    </button>
  );
}
