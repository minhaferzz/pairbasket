import { UNASSIGNED, type Device } from '@pairbasket/shared';
import { act, fireEvent, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDeviceFilters } from '../src/hooks/useDeviceFilters.js';
import { useSelection } from '../src/hooks/useSelection.js';
import { AREAS, CATEGORIES, makeDevice } from './fixtures.js';

const NO_MODS = { toggle: false, range: false };

describe('useDeviceFilters', () => {
  const lamp = makeDevice({ name: 'Lamp', areaId: 'area-office' });
  const kettle = makeDevice({ name: 'Kettle', areaId: 'area-kitchen' });
  const plug = makeDevice({ name: 'Plug', areaId: null });
  const devices = [lamp, kettle, plug];
  const setup = () => renderHook(() => useDeviceFilters({ devices, areas: AREAS, categories: CATEGORIES, tags: [] }));

  it('filters with the shared rules, and describes the filters in words', () => {
    const { result } = setup();
    expect(result.current.filtered).toHaveLength(3);
    expect(result.current.scope).toBe('All devices');
    act(() => result.current.update({ areaIds: ['area-office', UNASSIGNED], search: 'la' }));
    expect(result.current.filtered.map((d) => d.name)).toEqual(['Lamp']);
    expect(result.current.scope).toBe('Office · Unassigned · “la”');
    expect(result.current.active).toBe(true);
    // Each area chosen counts, as the Filters button shows.
    expect(result.current.activeCount).toBe(2);
  });

  it('clearing the filters, or applying the Filters sheet, keeps the search', () => {
    const { result } = setup();
    act(() => result.current.update({ search: 'k', incompleteOnly: true }));
    act(() => result.current.clearFilters());
    expect(result.current.criteria).toMatchObject({ search: 'k', incompleteOnly: false });
    act(() =>
      result.current.applyFilters({ ...result.current.criteria, search: 'ignored', areaIds: ['area-kitchen'] })
    );
    expect(result.current.criteria).toMatchObject({ search: 'k', areaIds: ['area-kitchen'] });
  });

  it('groups by area, A to Z, with Unassigned last', () => {
    const { result } = setup();
    expect(result.current.groups.map((g) => g.name)).toEqual(['Kitchen', 'Office', 'Unassigned']);
    expect(result.current.choices.areas[0]).toMatchObject({ value: UNASSIGNED, count: 1 });
  });
});

describe('useSelection', () => {
  const [a, b, c, d] = [1, 2, 3, 4].map((n) => makeDevice({ name: `D${n}` }));
  const all = [a!, b!, c!, d!];
  const setup = (visible: Device[] = all, escapeLeaves = true) => {
    const onOpen = vi.fn();
    const hook = renderHook(
      (props: { visible: Device[] }) =>
        useSelection({ visible: props.visible, order: props.visible, escapeLeaves, onOpen }),
      {
        initialProps: { visible },
      }
    );
    return { ...hook, onOpen };
  };

  it('a click opens a device; Cmd/Ctrl-click starts selecting with it', () => {
    const { result, onOpen } = setup();
    act(() => result.current.activate(a!, NO_MODS));
    expect(onOpen).toHaveBeenCalledWith(a);
    act(() => result.current.activate(b!, { toggle: true, range: false }));
    expect(result.current.selecting).toBe(true);
    expect(result.current.selected).toEqual([b]);
  });

  it('Shift-click selects the range from the last device clicked', () => {
    const { result } = setup();
    act(() => result.current.longPress(a!));
    act(() => result.current.activate(c!, { toggle: false, range: true }));
    expect(result.current.selected).toEqual([a, b, c]);
    act(() => result.current.activate(b!, NO_MODS));
    expect(result.current.selected).toEqual([a, c]);
  });

  it('a device hidden by a filter leaves the selection, and doesn’t come back with it', () => {
    const { result, rerender } = setup();
    act(() => result.current.add(all));
    rerender({ visible: [a!, b!] });
    expect(result.current.selected).toEqual([a, b]);
    rerender({ visible: all });
    expect(result.current.selected).toEqual([a, b]);
  });

  it('Escape stops selecting, unless a dialog has it', () => {
    const { result } = setup();
    act(() => result.current.longPress(a!));
    act(() => void fireEvent.keyDown(document, { key: 'Escape' }));
    expect(result.current.selecting).toBe(false);
    expect(result.current.selected).toEqual([]);

    const withDialog = setup(all, false);
    act(() => withDialog.result.current.longPress(a!));
    act(() => void fireEvent.keyDown(document, { key: 'Escape' }));
    expect(withDialog.result.current.selecting).toBe(true);
  });
});
