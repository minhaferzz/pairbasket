import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes } from 'react';
import { cx } from '../lib/cx.js';
import { inputClass } from './Field.js';

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  /** `md` matches the text fields in forms; `sm` is the compact size used in toolbars. */
  size?: 'md' | 'sm';
  /** Classes for the outer wrapper, e.g. a width. Forms default to full width. */
  wrapperClassName?: string;
}

const SIZES = {
  md: { select: 'pr-9', icon: 'right-3 w-4 h-4' },
  sm: { select: 'pr-7', icon: 'right-2 w-3.5 h-3.5' },
} as const;

/**
 * The app's dropdown. It is still a native <select>, so phones show their own picker and
 * keyboards and screen readers work as usual. The browser's own arrow and inner padding are
 * removed, so it lines up with the text fields beside it and uses the same chevron as the
 * filter bar.
 */
export function Select({ size = 'md', wrapperClassName = 'w-full', className = '', children, ...props }: SelectProps) {
  const s = SIZES[size];
  // inputClass's px-3 sets the left; the right leaves room for the chevron.
  return (
    <div className={`relative ${wrapperClassName}`}>
      <select
        {...props}
        className={cx(
          inputClass({ size }),
          'appearance-none text-slate-900 dark:text-slate-100 cursor-pointer',
          s.select,
          className
        )}>
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-slate-400 ${s.icon}`}
      />
    </div>
  );
}
