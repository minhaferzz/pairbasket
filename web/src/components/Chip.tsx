import { X } from 'lucide-react';
import type { ButtonHTMLAttributes, HTMLAttributes } from 'react';
import { cx } from '../lib/cx.js';

/**
 * neutral: a plain label (a tag, a count). brand: on, or PairBasket's own (Selected, Paired).
 * amber: needs attention (Incomplete). outline: a quieter label beside filled ones. brand-outline:
 * a quiet word in favour of something (why it's a best match).
 */
export type ChipTone = 'neutral' | 'brand' | 'amber' | 'outline' | 'brand-outline';

const TONES: Record<ChipTone, string> = {
  neutral: 'bg-subtle text-soft',
  brand: 'bg-brand-500/15 text-brand-600 dark:text-brand-400',
  amber: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  outline: 'border border-line-strong text-soft',
  'brand-outline': 'border border-brand-500/40 text-brand-600 dark:text-brand-400',
};

/** The look of a small rounded label, for an element that can't be a Chip (a button chip). */
export function chipClass({ tone = 'neutral' }: { tone?: ChipTone } = {}): string {
  return cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', TONES[tone]);
}

/** A small rounded label: a tag, a status, a count. */
export function Chip({ tone, className, ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: ChipTone }) {
  return <span className={cx(chipClass({ tone }), className)} {...props} />;
}

interface RemoveChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onClick'> {
  /** What it stands for, as shown: "Area: Kitchen". */
  children: string;
  onRemove: () => void;
  tone?: 'brand' | 'amber';
}

/** A chip that takes away what it names when pressed, with an ✕: an active filter. */
export function RemoveChip({ children, onRemove, tone = 'brand', className, ...props }: RemoveChipProps) {
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Remove ${children}`}
      className={cx(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer',
        tone === 'amber'
          ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
          : 'border-brand-500/30 bg-brand-500/10 text-brand-600 dark:text-brand-400',
        className
      )}
      {...props}>
      <span>{children}</span>
      <X className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}
