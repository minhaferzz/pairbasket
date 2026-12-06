import { ArrowRight, ChevronsUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../../../lib/cx.js';
import { eyebrowClass, panelClass } from '../../Card.js';
import { Checkbox } from '../../Checkbox.js';

/** A row with no sides: a checkbox or button, then its text. */
export const listRowClass = 'flex items-center gap-3 px-4 py-2.5';

/** The bar of buttons under a list, which stays in view at the bottom while the page scrolls. */
export const stickyFooterClass =
  'sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-surface/95 px-1 py-3 backdrop-blur';

/** A list in a tab, or what's said when it's empty. */
export function TabList({ empty, header, children }: { empty: string; header?: ReactNode; children: ReactNode[] }) {
  if (children.length === 0) return <p className="px-1 py-3 text-muted">{empty}</p>;
  return (
    <ul className={cx(panelClass, '@container max-h-128 overflow-y-auto divide-y divide-line')}>
      {header}
      {children}
    </ul>
  );
}

/** A row's name, a word on it, and the line under it. */
export function RowText({ name, chips, details }: { name: string; chips?: ReactNode; details: string }) {
  return (
    <span className="block min-w-0">
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{name || 'Unnamed device'}</span>
        {chips}
      </span>
      {details && (
        <span className="block truncate text-muted" title={details}>
          {details}
        </span>
      )}
    </span>
  );
}

/** What each side of a match is: a device here, and the Home Assistant device it's linked to. */
export const MATCH_SIDES = { here: 'In PairBasket', there: 'In Home Assistant' } as const;

export const sideLabelClass = cx(eyebrowClass, 'text-muted');
/** The two sides with an arrow between: side by side when the list (a `@container`) is wide enough. */
const sidesClass = 'grid gap-2 @lg:grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] @lg:items-center @lg:gap-4';
/** A row: its checkbox, the two sides, and its button, which goes on the first line when narrow. */
const rowClass = (check: boolean) =>
  cx(
    'grid items-start @lg:items-center gap-x-3 gap-y-2 px-4',
    check
      ? 'grid-cols-[auto_minmax(0,1fr)] @lg:grid-cols-[auto_minmax(0,1fr)_3rem]'
      : 'grid-cols-[minmax(0,1fr)] @lg:grid-cols-[minmax(0,1fr)_3rem]'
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
export function MatchHeader({ selection }: { selection?: MatchSelection }) {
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
        <span className="hidden @lg:block">{MATCH_SIDES.there}</span>
      </div>
      {/* In the rows' last column, right-aligned, running left over the space above the cards. */}
      <span className="hidden @lg:flex justify-end whitespace-nowrap font-normal normal-case tracking-normal">
        Click a match to change it
      </span>
    </li>
  );
}

/**
 * A device here and its Home Assistant device side by side (stacked when narrow), with an arrow
 * between: `here` describes the device, `there` is a MatchTarget. `check` goes before both,
 * `end` after them (a button; on the first line when stacked), and `actions` under them.
 *
 * A row that's `skipped` (it has a match, but isn't selected to link) is faded until it's
 * pointed at. One with no match yet isn't: it's waiting for a choice, so its picker and any
 * warning stay clear, and its unticked, disabled checkbox says it can't be linked yet.
 */
export function MatchRow({
  check,
  here,
  there,
  end,
  actions,
  skipped = false,
}: {
  check?: ReactNode;
  here: ReactNode;
  there: ReactNode;
  end?: ReactNode;
  actions?: ReactNode;
  skipped?: boolean;
}) {
  return (
    <li className={cx(rowClass(Boolean(check)), 'relative py-3')}>
      {check}
      <div
        className={cx(
          'min-w-0 space-y-1.5 transition-opacity',
          skipped && 'opacity-55 hover:opacity-100 focus-within:opacity-100'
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
          // Stacked, it sits on the first line, across from the checkbox and the In PairBasket label;
          // side by side, in the last column. It stays last for screen readers either way.
          className={cx('absolute right-4 top-3 flex @lg:static @lg:justify-start', skipped && 'opacity-55')}>
          {end}
        </div>
      )}
    </li>
  );
}

/**
 * The Home Assistant side of a MatchRow: the device chosen, as a card that opens the picker to
 * choose another, or a dashed one asking for a choice when there's none; either way with a
 * dropdown's up and down chevrons.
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
      {/* Up and down chevrons, as on a dropdown: "Click a match to change it" above says the rest. */}
      <ChevronsUpDown
        aria-hidden="true"
        className="size-4 shrink-0 text-soft group-hover:text-brand-600 dark:group-hover:text-brand-400"
      />
    </button>
  );
}
