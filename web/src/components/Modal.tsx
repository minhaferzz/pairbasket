import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CloseButton } from './Button.js';
import { cx } from '../lib/cx.js';

interface ModalProps {
  /** Closes it: Escape, a click on the dimmed area around it, or its own buttons. */
  onClose: () => void;
  /** The id of the heading that names the dialog for screen readers. */
  labelledBy: string;
  /** The id of the text that explains it, read after the name (confirmations). */
  describedBy?: string;
  /** `alertdialog` for a question that needs an answer, such as a confirmation. */
  role?: 'dialog' | 'alertdialog';
  /**
   * On phones: `top` pins it high (the scanner, so the camera stays put); `sheet` rises from
   * the bottom edge. Centred on wider screens either way.
   */
  align?: 'center' | 'top' | 'sheet';
  /** The panel's own width, padding and spacing, e.g. `max-w-md p-5 space-y-4`. */
  className?: string;
  /** The panel, which scrolls when its content is taller than the screen. */
  panelRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

/**
 * A dialog on the browser's own `<dialog>`, opened with showModal(): the page behind it is
 * inert and keeps its place, focus stays inside until it closes and then goes back to what
 * opened it, and Escape closes only the dialog on top when one opens above another.
 *
 * Mount it to open it and unmount it to close it, as the app's other state already does.
 *
 * On opening, focus goes to a control marked `data-autofocus` (a confirmation's Cancel, the
 * code field), or else to the panel itself, so opening one with the mouse doesn't put a focus
 * ring on its first button, and Tab still starts at the top.
 */
export function Modal({
  onClose,
  labelledBy,
  describedBy,
  role = 'dialog',
  align = 'center',
  className = '',
  panelRef,
  children,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const ownPanel = useRef<HTMLDivElement>(null);
  const panel = panelRef ?? ownPanel;
  // What had focus before it opened, noted while rendering: by the time an effect runs, a
  // control inside (autoFocus on a confirmation's Cancel) has already taken focus.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  // The latest onClose, without reopening the dialog each time the parent renders a new one.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    // After showModal, which focuses the first control; a control a parent rendered with
    // autoFocus couldn't take focus before the dialog was shown, hence data-autofocus.
    const preferred = dialog.querySelector<HTMLElement>('[data-autofocus]');
    (preferred ?? panel.current)?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
      opener?.focus();
    };
  }, [opener, panel]);

  return (
    // Escape is the keyboard's way out (the native cancel event); the click is for the dimmed area.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      role={role === 'alertdialog' ? 'alertdialog' : undefined}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-modal="true"
      onCancel={(e) => {
        // Only this dialog's own cancel: React passes a nested dialog's up to the ones around it.
        if (e.target !== e.currentTarget) return;
        // Escape: the parent decides (it unmounts the dialog), so the browser doesn't close it alone.
        e.preventDefault();
        onCloseRef.current();
      }}
      onClick={(e) => {
        // The panel ignores clicks that miss it, so a click on the dialog itself is on the dimmed area.
        if (e.target === e.currentTarget) onCloseRef.current();
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-inherit backdrop:bg-black/60 backdrop:backdrop-blur-xs">
      <div
        className={`pointer-events-none flex h-full justify-center ${
          align === 'sheet'
            ? 'items-end sm:items-center sm:p-4'
            : align === 'top'
              ? 'items-start sm:items-center p-4'
              : 'items-center p-4'
        }`}>
        <div
          ref={panel}
          tabIndex={-1}
          className={`pointer-events-auto w-full overflow-y-auto focus:outline-none border border-line bg-surface shadow-2xl ${
            align === 'sheet' ? 'max-h-[85dvh] rounded-t-2xl sm:rounded-2xl' : 'max-h-[calc(100dvh-2rem)] rounded-2xl'
          } ${className}`}>
          {children}
        </div>
      </div>
    </dialog>
  );
}

interface ModalHeaderProps {
  /** The heading's id: the same as the Modal's `labelledBy`. */
  id: string;
  title: ReactNode;
  /** A line under the title: what it's for, or which step this is. */
  subtitle?: ReactNode;
  /** More below the subtitle, such as a count of what's been saved. */
  children?: ReactNode;
  onClose: () => void;
  className?: string;
}

/** A dialog's title, with an optional line under it, and the close button. */
export function ModalHeader({ id, title, subtitle, children, onClose, className }: ModalHeaderProps) {
  return (
    <div className={cx('flex items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h3 id={id} className="text-base font-semibold">
          {title}
        </h3>
        {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        {children}
      </div>
      <CloseButton onClick={onClose} />
    </div>
  );
}
