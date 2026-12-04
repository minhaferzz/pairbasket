import { describe, expect, it } from 'vitest';

import { PAGE_WIDTH, PANEL_WIDTH, gridColumns, panelInset, toRows } from '../src/lib/layout';

/** The device list's content width for a window `width` wide: capped at PAGE_WIDTH, less its 16pt sides. */
const listWidth = (width: number) => Math.min(width, PAGE_WIDTH) - 32;

describe('device grid columns', () => {
  it('keeps one column on phones, even large ones', () => {
    expect(gridColumns(listWidth(320))).toBe(1);
    expect(gridColumns(listWidth(390))).toBe(1);
    expect(gridColumns(listWidth(440))).toBe(1);
    // A 600dp Android tablet held upright is still too narrow for two cards.
    expect(gridColumns(listWidth(600))).toBe(1);
  });

  it('shows two on a tablet held upright and three held sideways', () => {
    expect(gridColumns(listWidth(744))).toBe(2); // iPad mini
    expect(gridColumns(listWidth(834))).toBe(2); // iPad Air 11"
    expect(gridColumns(listWidth(1024))).toBe(3); // iPad Pro 13", upright
    expect(gridColumns(listWidth(1194))).toBe(3); // iPad Pro 11", sideways
  });

  it('never shows more than three, however wide', () => {
    expect(gridColumns(listWidth(1366))).toBe(3);
    expect(gridColumns(5000)).toBe(3);
  });

  it('shows one when there is no width yet', () => {
    expect(gridColumns(0)).toBe(1);
    expect(gridColumns(-32)).toBe(1);
  });
});

describe('toRows', () => {
  it('cuts a list into rows, the last one short', () => {
    expect(toRows([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(toRows([1, 2, 3], 3)).toEqual([[1, 2, 3]]);
    expect(toRows([1, 2], 1)).toEqual([[1], [2]]);
  });

  it('gives no rows for no items, and treats a column count below one as one', () => {
    expect(toRows([], 3)).toEqual([]);
    expect(toRows(['a', 'b'], 0)).toEqual([['a'], ['b']]);
  });
});

describe('panelInset', () => {
  it('leaves a phone-width panel where it is', () => {
    expect(panelInset(390)).toBe(0);
    expect(panelInset(PANEL_WIDTH + 16)).toBe(0);
  });

  it('centres the panel on a wider screen', () => {
    const width = 1024;
    const inset = panelInset(width);
    // Its own 8pt margins on each side, inside the inset.
    expect(width - inset * 2 - 16).toBe(PANEL_WIDTH);
  });
});
