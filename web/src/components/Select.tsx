import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes } from 'react';

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  /** `md` matches the text fields in forms; `sm` is the compact size used in toolbars. */
  size?: 'md' | 'sm';
  /** Classes for the outer wrapper, e.g. a width. Forms default to full width. */
  wrapperClassName?: string;
}

const SIZES = {
  md: { select: 'pl-3 pr-9 py-2', icon: 'right-3 w-4 h-4' },
  sm: { select: 'pl-2.5 pr-7 py-1.5', icon: 'right-2 w-3.5 h-3.5' },
} as const;

/**
 * The app's dropdown. It is still a native <select>, so phones show their own picker and
 * keyboards and screen readers work as usual. The browser's own arrow and inner padding are
 * removed, so it lines up with the text fields beside it and uses the same chevron as the
 * filter bar.
 */
export function Select({ size = 'md', wrapperClassName = 'w-full', className = '', children, ...props }: SelectProps) {
  const s = SIZES[size];
  return (
    <div className={`relative ${wrapperClassName}`}>
      <select
        {...props}
        className={`w-full appearance-none ${s.select} rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 text-slate-900 dark:text-slate-100 cursor-pointer hover:border-slate-300 dark:hover:border-night-600 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-slate-400 ${s.icon}`}
      />
    </div>
  );
}
