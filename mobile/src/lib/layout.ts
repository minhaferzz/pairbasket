/**
 * Sizes for tablets and other wide screens. On a phone none of these change anything: every
 * screen keeps its single column. Plain numbers and functions (no React Native), so they're
 * tested on their own; the hooks and components that use them are in `components/Layout.tsx`.
 */

/** From this window width up, sheets open as a centred card instead of from the bottom edge. */
export const WIDE = 600;

/** From this window width up, Settings and a device's page are laid out in two columns. */
export const TWO_COLUMNS = 720;

/** The widest a single column of rows, a form or a list of text gets; wider leaves margins. */
export const READABLE_WIDTH = 680;

/** The widest a page in two or more columns gets. */
export const PAGE_WIDTH = 1100;

/** The widest the found-code panel over the camera and a centred sheet get. */
export const PANEL_WIDTH = 560;

/** The narrowest a device card in the grid gets before the grid drops a column. */
const CARD_MIN_WIDTH = 300;

/** The space between cards, across and down: the list's gap between rows. */
export const GRID_GAP = 12;

/** How many device cards fit side by side in `width` (the list's content width): 1 to 3. */
export function gridColumns(width: number): number {
  const fit = Math.floor((width + GRID_GAP) / (CARD_MIN_WIDTH + GRID_GAP));
  return Math.min(3, Math.max(1, fit));
}

/** Cuts a list into rows of `columns`; the last row may be short. */
export function toRows<T>(items: readonly T[], columns: number): T[][] {
  const size = Math.max(1, Math.floor(columns));
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) rows.push(items.slice(i, i + size));
  return rows;
}

/**
 * How far in from each side a panel `PANEL_WIDTH` wide sits, centred in `width`: 0 while it
 * fills the width anyway (its own margins still apply).
 */
export function panelInset(width: number, margin = 8): number {
  return Math.max(0, Math.floor((width - PANEL_WIDTH - margin * 2) / 2));
}
