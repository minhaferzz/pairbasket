import { useEffect, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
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

/** A checkbox with its words beside it, all of it clickable: a filter such as "Hide linked". */
export function CheckboxLabel({
  checked,
  onChange,
  children,
  className,
  title,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  className?: string;
  /** More on what it does, shown on hover. */
  title?: string;
}) {
  return (
    <label title={title} className={cx('inline-flex w-fit items-center gap-1.5 cursor-pointer text-soft', className)}>
      <Checkbox checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}
