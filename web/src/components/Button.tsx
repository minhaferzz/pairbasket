import { X } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '../lib/cx.js';

/**
 * primary: the one thing a dialog or section is for (Save, Add device).
 * secondary: everything beside it (Cancel, Export).
 * danger: the confirm button of a question about deleting something.
 * danger-soft: a button that starts a deletion (Delete, Empty Trash, Disconnect); it asks first.
 * dashed: adds another of something to a list (Add another code).
 */
/** A link within text: the About links, the API docs. */
export const linkClass = 'underline hover:text-brand-600 dark:hover:text-brand-400';

export type ButtonVariant = 'primary' | 'secondary' | 'brand-soft' | 'danger' | 'danger-soft' | 'dashed';
/** sm in toolbars and lists, md in dialogs and forms, lg for a full-width call to action. */
export type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700',
  // Raised, with a stronger border: it stands out on a card, a dialog or a panel alike.
  secondary: 'border border-line-strong bg-raised text-control hover:bg-raised-hover',
  // Green, but quieter than primary: a side action on a card, such as Open in Home Assistant.
  'brand-soft': 'border border-brand-600/40 bg-brand-600/10 text-brand-700 hover:bg-brand-600/20 dark:text-brand-400',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  'danger-soft': 'bg-red-600/10 text-red-600 hover:bg-red-600/20 dark:text-red-400',
  dashed: 'border border-dashed border-line-strong text-control hover:border-brand-500',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-3.5 py-2 text-xs',
  lg: 'h-11 px-4 text-sm',
};

/**
 * The look of a button, for an element that acts as one but isn't a <button>: a link that
 * downloads, or the label around a file input.
 */
export function buttonClass({
  variant = 'secondary',
  size = 'md',
  block = false,
}: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean } = {}): string {
  return cx(
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold cursor-pointer transition-colors',
    'disabled:cursor-not-allowed disabled:opacity-50',
    VARIANTS[variant],
    SIZES[size],
    block && 'w-full'
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Full width. */
  block?: boolean;
}

/**
 * The app's button. `type` is "button" unless given, so it never submits a form by accident.
 * `className` is for layout (width, margins, shrink); change the look with the props, since a
 * second padding or colour class doesn't reliably win over the built-in one.
 */
export function Button({ variant, size, block, className, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cx(buttonClass({ variant, size, block }), className)} {...props} />;
}

/**
 * An icon button's colours. neutral, brand and danger are grey until hovered, then grey, green
 * or red (open, add, delete); success is green throughout (Save).
 */
export type IconButtonTone = 'neutral' | 'brand' | 'danger' | 'success';

const ICON_TONES: Record<IconButtonTone, string> = {
  neutral: 'text-slate-400 hover:bg-subtle hover:text-control',
  brand: 'text-slate-400 hover:bg-brand-500/10 hover:text-brand-500',
  danger: 'text-slate-400 hover:bg-red-500/10 hover:text-red-500',
  success: 'text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400',
};

/**
 * The look of an icon-only button. `sm` is the tighter one in a dialog's header; `filled` gives
 * it a quiet background so it reads as a button at rest (a dialog's close button).
 */
export function iconButtonClass({
  tone = 'neutral',
  size = 'md',
  filled = false,
}: { tone?: IconButtonTone; size?: 'sm' | 'md'; filled?: boolean } = {}): string {
  return cx(
    'inline-flex shrink-0 items-center justify-center rounded-lg cursor-pointer transition-colors',
    'disabled:cursor-not-allowed disabled:opacity-50',
    size === 'sm' ? 'p-1.5' : 'p-2',
    filled ? 'bg-subtle text-muted hover:text-control' : ICON_TONES[tone]
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** What it does, for screen readers and as the hover tooltip: an icon alone has no name. */
  label: string;
  tone?: IconButtonTone;
  size?: 'sm' | 'md';
  filled?: boolean;
  children: ReactNode;
}

/** A button that is only an icon. It needs a `label`, which names it and shows on hover. */
export function IconButton({
  label,
  tone,
  size,
  filled,
  className,
  type = 'button',
  title,
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={title ?? label}
      className={cx(iconButtonClass({ tone, size, filled }), className)}
      {...props}
    />
  );
}

/** The ✕ in a dialog's corner. */
export function CloseButton({ onClick, label = 'Close' }: { onClick: () => void; label?: string }) {
  return (
    <IconButton label={label} onClick={onClick} size="sm" filled>
      <X className="h-4 w-4" aria-hidden="true" />
    </IconButton>
  );
}

/** brand: a green link-like action (Change, Show all). muted: a quieter one (Skip, Clear all). */
export type TextButtonTone = 'brand' | 'muted';

/**
 * The look of a button that reads as a link: text only, underlined on hover. It takes its
 * size from the text around it; add text-xs or padding through `className`.
 */
export function textButtonClass({ tone = 'brand' }: { tone?: TextButtonTone } = {}): string {
  return cx(
    'inline-flex items-center gap-1 font-semibold cursor-pointer hover:underline',
    'disabled:cursor-not-allowed disabled:opacity-50',
    tone === 'brand' ? 'text-brand-600 dark:text-brand-400' : 'text-muted hover:text-control'
  );
}

/** A button that reads as a link, for small actions inside text or beside a label. */
export function TextButton({
  tone,
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: TextButtonTone }) {
  return <button type={type} className={cx(textButtonClass({ tone }), className)} {...props} />;
}
