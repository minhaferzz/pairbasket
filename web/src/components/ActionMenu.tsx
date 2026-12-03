import { ChevronDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface ActionMenuItem {
  key: string;
  label: string;
  /** One line on what the option is for. */
  description?: string;
  /** A link (downloads served by the API) or an action, not both. */
  href?: string;
  onSelect?: () => void;
  /** Draws a divider above this item. */
  separated?: boolean;
}

interface ActionMenuProps {
  label: string;
  icon?: ReactNode;
  items: ActionMenuItem[];
  /** Which way the list opens: up from a footer, down from a toolbar. */
  direction?: 'up' | 'down';
  align?: 'left' | 'right';
  buttonClassName?: string;
}

/**
 * A button that opens a short list of choices, each with a description: the device screen's
 * Download and Settings' Export. Escape closes it (and only it) and returns focus to the
 * button; so does a click outside.
 */
export function ActionMenu({
  label,
  icon,
  items,
  direction = 'down',
  align = 'left',
  buttonClassName = 'px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-night-700 bg-slate-100 dark:bg-night-800 hover:opacity-90',
}: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // The preferred side, flipped when the menu would run off the screen (the same button sits
  // on the right of a wide footer but on the left once a phone wraps it).
  const [side, setSide] = useState(align);

  useLayoutEffect(() => {
    if (!open) {
      setSide(align);
      return;
    }
    const rect = menuRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return;
    if (rect.left < 8 && side === 'right') setSide('left');
    else if (rect.right > window.innerWidth - 8 && side === 'left') setSide('right');
  }, [open, side, align]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Handled here: not by a dialog the menu is in (preventDefault stops a native <dialog>
      // from closing on this Escape) nor by the app's own Escape handling.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      ref.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]')?.focus();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const itemClass = (separated?: boolean) =>
    `block w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-650 cursor-pointer ${
      separated ? 'border-t border-slate-200 dark:border-night-600' : ''
    }`;
  const body = (item: ActionMenuItem) => (
    <>
      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{item.label}</div>
      {item.description && <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.description}</div>}
    </>
  );

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`${buttonClassName} inline-flex items-center gap-1.5 cursor-pointer`}
        aria-expanded={open}
        aria-haspopup="menu">
        {icon}
        <span>{label}</span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          className={`absolute ${direction === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} ${
            side === 'right' ? 'right-0' : 'left-0'
          } w-60 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-300 dark:border-night-500 bg-white dark:bg-night-750 shadow-2xl shadow-black/50 ring-1 ring-black/5 dark:ring-black/40 py-1 z-20`}>
          {items.map((item) =>
            item.href ? (
              <a
                key={item.key}
                role="menuitem"
                href={item.href}
                onClick={() => setOpen(false)}
                className={itemClass(item.separated)}>
                {body(item)}
              </a>
            ) : (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onSelect?.();
                }}
                className={itemClass(item.separated)}>
                {body(item)}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
