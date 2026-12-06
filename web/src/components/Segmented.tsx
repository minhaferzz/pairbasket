import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../lib/cx.js';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** How many it holds, in a pill after the label: a tab's list. None is shown for 0, a list that's done. */
  count?: number;
}

interface SegmentedProps<T extends string> {
  /** Names the group for screen readers: "Theme", "Which code". */
  label: string;
  /**
   * `tabs` when picking one changes what's shown below (Scan, Photo, Type); `radio` when it's a
   * setting (Theme).
   */
  kind: 'tabs' | 'radio';
  /**
   * `track`: options on a quiet track, the picked one raised (the default). `underline`: words,
   * the picked one underlined, for tabs above a list, where a track would look like the filters
   * inside it: two to a row on a phone, so none is pushed out of sight, with lines between them
   * so the grid reads as separate tabs; one row, without the lines, from `sm`.
   */
  look?: 'track' | 'underline';
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Layout of the group: its grid columns, or inline-grid for one that fits its options. */
  className?: string;
  /** For columns worked out at runtime (one per code). */
  style?: CSSProperties;
  /** Height or padding of each option. */
  optionClassName?: string;
}

/**
 * A row of options with one picked, on a quiet track (the theme picker, the add-a-code tabs)
 * or underlined (the Home Assistant matching tabs).
 * Only the picked option is in the Tab order; the arrow keys, Home and End move between the
 * options and pick as they go, as a tab list or radio group does.
 */
export function Segmented<T extends string>({
  label,
  kind,
  look = 'track',
  options,
  value,
  onChange,
  className,
  style,
  optionClassName,
}: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const last = options.length - 1;
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? index === last
          ? 0
          : index + 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? index === 0
            ? last
            : index - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role={kind === 'tabs' ? 'tablist' : 'radiogroup'}
      aria-label={label}
      style={style}
      className={cx(
        look === 'track'
          ? 'grid gap-1 rounded-xl border border-line bg-subtle p-1 text-xs font-medium'
          : 'grid grid-cols-2 border-b border-line text-sm font-medium sm:flex sm:gap-5',
        className
      )}>
      {options.map((option, index) => {
        const picked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role={kind === 'tabs' ? 'tab' : 'radio'}
            aria-selected={kind === 'tabs' ? picked : undefined}
            aria-checked={kind === 'radio' ? picked : undefined}
            tabIndex={picked ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={cx(
              'inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors',
              look === 'track'
                ? cx(
                    'rounded-lg',
                    picked
                      ? 'bg-surface font-semibold text-slate-900 shadow-xs dark:text-white'
                      : 'text-muted hover:text-control'
                  )
                : cx(
                    'min-w-0 whitespace-nowrap border-b-2 px-1 pb-2.5 pt-1 sm:shrink-0',
                    // On a phone: a line after the left one in a row, and above the second row. The
                    // first row's own space above it lets that line run up to whatever is above.
                    index % 2 === 0 && index < options.length - 1 && 'border-r border-r-line sm:border-r-0',
                    index < 2 && 'pt-3 sm:pt-1',
                    index >= 2 && 'border-t border-t-line pt-2.5 sm:border-t-0 sm:pt-1',
                    // The picked one: tinted on a phone, where its cell is big enough to fill.
                    picked
                      ? 'border-brand-500 bg-brand-500/10 font-semibold text-brand-700 dark:text-brand-300 sm:bg-transparent sm:text-slate-900 sm:dark:text-white'
                      : 'border-transparent text-muted hover:text-control'
                  ),
              optionClassName
            )}>
            {option.label}
            {option.count !== undefined && option.count > 0 && (
              <span
                className={cx(
                  'rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums leading-4',
                  picked ? 'bg-brand-500/15 text-brand-700 dark:text-brand-300' : 'bg-line text-soft'
                )}>
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
