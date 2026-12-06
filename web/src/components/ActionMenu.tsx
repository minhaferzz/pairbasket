import { ChevronDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { popoverClass } from './Card.js';

export interface ActionMenuItem {
  key: string;
  label: string;
  /** One line on what the option is for. */
  description?: string;
  /** A link (downloads served by the API) or an action, not both. */
  href?: string;
  /** Opens `href` in a new tab: a page elsewhere, such as Home Assistant's. */
  external?: boolean;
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
  /**
   * Shows only `icon` on the button, with `label` as its name for screen readers: a row's
   * "more" (⋯) menu, where a word on every row would crowd it.
   */
  iconOnly?: boolean;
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
  buttonClassName = 'px-3 py-1.5 rounded-lg text-xs font-medium border border-line bg-subtle hover:opacity-90',
  iconOnly = false,
}: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // The preferred side, flipped when the menu would run off the screen (the same button sits
  // on the right of a wide footer but on the left once a phone wraps it).
  const [side, setSide] = useState(align);
  // Closed, it goes back to the preferred side for next time (set while rendering, as React
  // recommends for state that follows another).
  if (!open && side !== align) setSide(align);
  // The same for up and down: one opening down from a row near the bottom of a scrolling list
  // opens up instead, so it isn't cut off.
  const [vertical, setVertical] = useState(direction);
  if (!open && vertical !== direction) setVertical(direction);

  useLayoutEffect(() => {
    if (!open) return;
    const rect = menuRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return;
    if (rect.left < 8 && side === 'right') setSide('left');
    else if (rect.right > window.innerWidth - 8 && side === 'left') setSide('right');
    if (vertical === 'down' && rect.bottom > clipBottom(ref.current)) {
      const button = ref.current?.getBoundingClientRect();
      // Only when there's room above.
      if (button && button.top - rect.height - 8 > 0) setVertical('up');
    }
  }, [open, side, align, vertical]);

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
    `block w-full px-3 py-2 text-left hover:bg-raised-hover cursor-pointer ${
      separated ? 'border-t border-line-strong' : ''
    }`;
  const body = (item: ActionMenuItem) => (
    <>
      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{item.label}</div>
      {item.description && <div className="text-[11px] text-muted">{item.description}</div>}
    </>
  );

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`${buttonClassName} inline-flex items-center gap-1.5 cursor-pointer`}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        aria-expanded={open}
        aria-haspopup="menu">
        {icon}
        {!iconOnly && (
          <>
            <span>{label}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          </>
        )}
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          className={`absolute ${vertical === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} ${
            side === 'right' ? 'right-0' : 'left-0'
          } w-60 max-w-[calc(100vw-2rem)] ${popoverClass} py-1 z-20`}>
          {items.map((item) =>
            item.href ? (
              <a
                key={item.key}
                role="menuitem"
                href={item.href}
                {...(item.external && { target: '_blank', rel: 'noreferrer' })}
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

/** The bottom of what can be seen of `el`: the window's, or a scrolling box's above it. */
function clipBottom(el: HTMLElement | null): number {
  let bottom = window.innerHeight;
  for (let node = el?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'hidden') {
      bottom = Math.min(bottom, node.getBoundingClientRect().bottom);
    }
  }
  return bottom - 8;
}
