import type { HTMLAttributes } from 'react';
import { cx } from '../lib/cx.js';

/** A card on the page: a Settings section, an empty state. */
export const cardClass = 'rounded-2xl border border-line bg-surface';

/** A box inside a card or dialog, a step lower: a code's details, a preview. */
export const panelClass = 'rounded-xl border border-line bg-field';

/** A menu or list that opens over the page: Actions, a filter's options, tag suggestions. */
/** Small capitals over a section of a list or a panel: "In PairBasket", "Best matches". */
export const eyebrowClass = 'text-[11px] font-semibold uppercase tracking-wide';

export const popoverClass = 'rounded-xl border border-line-strong bg-raised shadow-xl';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(cardClass, className)} {...props} />;
}

export function Panel({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(panelClass, className)} {...props} />;
}

/** What a list shows when it has nothing in it: "Trash is empty." */
export function EmptyState({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cx('rounded-xl border border-dashed border-line py-6 text-center text-muted', className)}
      {...props}
    />
  );
}
