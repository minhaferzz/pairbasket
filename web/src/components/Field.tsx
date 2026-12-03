import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { cx } from '../lib/cx.js';

/**
 * The look of a text field: the same border, fill and green focus as every other field
 * (Select uses it too). `sm` is the compact size in toolbars and inline forms; `valid` gives it
 * a green border once what's typed has been read (a pairing code).
 */
export function inputClass({ size = 'md', valid = false }: { size?: 'sm' | 'md'; valid?: boolean } = {}): string {
  return cx(
    'w-full rounded-lg border bg-field field-focus disabled:cursor-not-allowed disabled:opacity-50',
    valid ? 'border-emerald-500' : 'border-line hover:border-line-strong',
    size === 'sm' ? 'px-3 py-1.5' : 'px-3 py-2'
  );
}

interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: 'sm' | 'md';
  valid?: boolean;
}

/** A one-line text field. Give it an `id` and a Field (or an aria-label) to name it. */
export function TextInput({ size, valid, className, type = 'text', ...props }: TextInputProps) {
  return <input type={type} className={cx(inputClass({ size, valid }), className)} {...props} />;
}

/** A text field of several lines. */
export function TextArea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(inputClass(), className)} {...props} />;
}

interface FieldProps {
  /** The field's id, so clicking the label focuses it and screen readers read it. */
  htmlFor: string;
  label: ReactNode;
  /** A short note after the label, in lighter text: "(optional)". */
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** A label above a field. */
export function Field({ htmlFor, label, hint, className, children }: FieldProps) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1 block font-medium">
        {label}
        {/* The space outside the span, so the name is "Serial number (optional)", not "…number(optional)". */}
        {hint && ' '}
        {hint && <span className="font-normal text-muted">{hint}</span>}
      </label>
      {children}
    </div>
  );
}
