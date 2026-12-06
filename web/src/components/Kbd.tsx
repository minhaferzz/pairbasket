import type { HTMLAttributes } from 'react';
import { cx } from '../lib/cx.js';

/** A key to press, drawn as a keycap: "Enter", "↑↓". */
export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cx(
        'inline-flex items-center gap-1 rounded-md border border-line-strong bg-subtle px-1.5 py-px font-sans text-[11px] font-medium text-soft',
        className
      )}
      {...props}
    />
  );
}
