import { ArrowRight, ChevronsUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../../../lib/cx.js';
import { Checkbox } from '../../Checkbox.js';

/** What each side of a match is: a device here, and the Home Assistant device it's linked to. */
export const MATCH_SIDES = { here: 'In PairBasket', there: 'In Home Assistant' } as const;

const sideLabelClass = 'text-[11px] font-semibold uppercase tracking-wide text-muted';
/** The two sides with an arrow between: side by side when the list (a `@container`) is wide enough. */
const sidesClass = 'grid gap-2 @lg:grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] @lg:items-center @lg:gap-4';
/** A row: its checkbox, the two sides, and its button, which goes under the sides when narrow. */
const rowClass = (check: boolean) =>
  cx(
    'grid items-start @lg:items-center gap-x-3 gap-y-2 px-4',
    check
      ? 'grid-cols-[auto_minmax(0,1fr)] @lg:grid-cols-[auto_minmax(0,1fr)_4.5rem]'
      : 'grid-cols-[minmax(0,1fr)] @lg:grid-cols-[minmax(0,1fr)_4.5rem]'
  );

/** A side's name on each side while they're stacked; above the list once side by side. */
const SideLabel = ({ children }: { children: ReactNode }) => (
  <span className={cx('block mb-0.5 @lg:sr-only', sideLabelClass)}>{children}</span>
);

/** The list's checkbox for all its rows, and how many are selected. */
export interface MatchSelection {
  checked: boolean | 'mixed';
  count: number;
  disabled: boolean;
  onChange: (all: boolean) => void;
}

/**
 * The names of the two sides at the top of a list of MatchRows, and with `selection`, a checkbox
 * to select all its rows and how many are.
 */
export function MatchHeader({ selection, end = false }: { selection?: MatchSelection; end?: boolean }) {
  return (
    <li className={cx(rowClass(Boolean(selection)), 'sticky top-0 z-10 py-2 bg-subtle', sideLabelClass)}>
      {selection && (
        <Checkbox
          aria-label="Select all"
          checked={selection.checked}
          disabled={selection.disabled}
          onChange={() => selection.onChange(selection.checked !== true)}
        />
      )}
      <div className={sidesClass}>
        <span>
          {MATCH_SIDES.here}
          {selection && selection.count > 0 && (
            <span className="ml-1.5 text-brand-600 dark:text-brand-400">({selection.count} selected)</span>
          )}
        </span>
        <span className="hidden @lg:block" />
        <span className="hidden @lg:flex items-center justify-between gap-3">
          <span>{MATCH_SIDES.there}</span>
          <span className="font-normal normal-case tracking-normal">Click a match to change it</span>
        </span>
      </div>
      {end && <span className="hidden @lg:block" />}
    </li>
  );
}

/**
 * A device here and its Home Assistant device side by side (stacked when narrow), with an arrow
 * between: `here` describes the device, `there` is a MatchTarget. `check` goes before both,
 * `end` after them (a button), and `actions` under them. A row that's `dimmed` (not selected)
 * is faded until it's pointed at.
 */
export function MatchRow({
  check,
  here,
  there,
  end,
  actions,
  dimmed = false,
}: {
  check?: ReactNode;
  here: ReactNode;
  there: ReactNode;
  end?: ReactNode;
  actions?: ReactNode;
  dimmed?: boolean;
}) {
  return (
    <li className={cx(rowClass(Boolean(check)), 'py-3')}>
      {check}
      <div
        className={cx(
          'min-w-0 space-y-1.5 transition-opacity',
          dimmed && 'opacity-55 hover:opacity-100 focus-within:opacity-100'
        )}>
        <div className={sidesClass}>
          <div className="min-w-0">
            <SideLabel>{MATCH_SIDES.here}</SideLabel>
            {here}
          </div>
          <ArrowRight aria-hidden="true" className="hidden @lg:block size-4 text-muted" />
          {there}
        </div>
        {actions && <div className="flex flex-wrap justify-end gap-x-4 gap-y-1">{actions}</div>}
      </div>
      {end && (
        <div
          className={cx(
            'flex justify-end',
            Boolean(check) && 'col-start-2 @lg:col-start-auto',
            dimmed && 'opacity-55'
          )}>
          {end}
        </div>
      )}
    </li>
  );
}

/**
 * The Home Assistant side of a MatchRow: the device chosen, as a card that opens the picker to
 * choose another, or a dashed one asking for a choice when there's none.
 */
export function MatchTarget({
  children,
  placeholder,
  onClick,
  ...aria
}: {
  /** The chosen device, or null for none. */
  children: ReactNode | null;
  placeholder: string;
  onClick: () => void;
  'aria-label': string;
}) {
  const chosen = children !== null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className={cx(
        'group flex w-full min-w-0 items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left cursor-pointer',
        'transition-colors hover:border-brand-500/60',
        chosen ? 'border-line bg-surface' : 'border-dashed border-line-strong'
      )}
      {...aria}>
      <span className="min-w-0 flex-1">
        <SideLabel>{MATCH_SIDES.there}</SideLabel>
        {chosen ? children : <span className="text-soft">{placeholder}</span>}
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-soft group-hover:text-brand-600 dark:group-hover:text-brand-400">
        {chosen ? 'Change' : 'Choose'}
        <ChevronsUpDown aria-hidden="true" className="size-3.5" />
      </span>
    </button>
  );
}
