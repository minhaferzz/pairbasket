import { useEffect, useRef, type InputHTMLAttributes } from 'react';
import { cx } from '../lib/cx.js';

/**
 * A checkbox in the brand colour. `checked="mixed"` shows a dash, for one that selects a list
 * of which only some are selected.
 */
export function Checkbox({
  checked,
  className,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'checked'> & { checked: boolean | 'mixed' }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = checked === 'mixed';
  }, [checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked === true}
      className={cx('size-4 shrink-0 cursor-pointer accent-brand-600 disabled:cursor-not-allowed', className)}
      {...props}
    />
  );
}
