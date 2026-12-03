import type { Device } from '@pairbasket/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CardModifiers } from '../components/DeviceCard.js';

/**
 * Selecting devices for a bulk edit, merge or delete. The selection never outlives what's on
 * screen: a filter or search that hides a selected device drops it, since bulk actions can't
 * be undone. Cmd/Ctrl-click or a long-press starts selecting; Shift-click selects a range in
 * screen order; Escape stops, unless a dialog is open (Escape is then the dialog's).
 */
export function useSelection({
  visible,
  order,
  escapeLeaves,
  onOpen,
}: {
  /** The devices on screen. */
  visible: Device[];
  /** The same, in the order they're shown (by area, without collapsed areas), for ranges. */
  order: Device[];
  /** Whether Escape stops selecting: not while a dialog is open. */
  escapeLeaves: boolean;
  /** A click that isn't selecting opens the device. */
  onOpen: (device: Device) => void;
}) {
  const [selecting, setSelecting] = useState(false);
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  // The card a Shift-click range starts from: the last one clicked or long-pressed.
  const anchor = useRef<string | null>(null);

  // When what's on screen changes, the selection is trimmed to it in the same render (React's
  // pattern for state that follows a prop), rather than in an effect, which would render twice.
  const [shownBefore, setShownBefore] = useState(visible);
  if (visible !== shownBefore) {
    setShownBefore(visible);
    setIds((prev) => {
      if (prev.size === 0) return prev;
      const shown = new Set(visible.map((d) => d.id));
      const next = new Set([...prev].filter((id) => shown.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }

  // The intersection, not the raw Set, is what every bulk action and counter reads from.
  const selected = useMemo(() => visible.filter((d) => ids.has(d.id)), [visible, ids]);

  const start = useCallback(() => setSelecting(true), []);
  const exit = useCallback(() => {
    setSelecting(false);
    setIds(new Set());
    anchor.current = null;
  }, []);
  const startWith = (device: Device) => {
    setSelecting(true);
    setIds(new Set([device.id]));
    anchor.current = device.id;
  };
  /** Adds these to the selection: Select all, or an area's devices. */
  const add = useCallback((devices: Device[]) => setIds((prev) => new Set([...prev, ...devices.map((d) => d.id)])), []);
  const clear = useCallback(() => setIds(new Set()), []);

  const activate = (device: Device, mods: CardModifiers) => {
    if (!selecting) {
      if (mods.toggle || mods.range) startWith(device);
      else onOpen(device);
      return;
    }
    const from = order.findIndex((d) => d.id === anchor.current);
    const to = order.findIndex((d) => d.id === device.id);
    if (mods.range && from >= 0 && to >= 0) {
      add(order.slice(Math.min(from, to), Math.max(from, to) + 1));
    } else {
      setIds((prev) => {
        const next = new Set(prev);
        if (next.has(device.id)) next.delete(device.id);
        else next.add(device.id);
        return next;
      });
    }
    anchor.current = device.id;
  };

  const longPress = (device: Device) => {
    if (!selecting) {
      startWith(device);
      return;
    }
    setIds((prev) => new Set(prev).add(device.id));
    anchor.current = device.id;
  };

  useEffect(() => {
    if (!selecting || !escapeLeaves) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) exit();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selecting, escapeLeaves, exit]);

  return {
    selecting,
    selected,
    isSelected: (id: string) => ids.has(id),
    start,
    exit,
    add,
    clear,
    activate,
    longPress,
  };
}

export type Selection = ReturnType<typeof useSelection>;
