import type { ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions, type ViewStyle } from 'react-native';

import { PAGE_WIDTH, READABLE_WIDTH, TWO_COLUMNS, WIDE } from '@/lib/layout';

/**
 * Caps a column at `maxWidth` and centres it, on any screen wider than that. Add it to a
 * scroll view's `contentContainerStyle` (the scroll bars and pull-to-refresh stay at the
 * edges), or to any view's style. It measures from the container, not the window, so it also
 * holds inside an iPad form sheet, which is narrower than the window.
 */
export function capped(maxWidth: number): ViewStyle {
  return { width: '100%', maxWidth, alignSelf: 'center' };
}

/** A single column of rows, a form or text: `capped(READABLE_WIDTH)`. */
export const readable = capped(READABLE_WIDTH);

/** True on a tablet (or any window at least `WIDE` across), in either orientation. */
export function useWide(): boolean {
  return useWindowDimensions().width >= WIDE;
}

/** True when the window has room for Settings and a device's page in two columns. */
export function useTwoColumns(): boolean {
  return useWindowDimensions().width >= TWO_COLUMNS;
}

/**
 * Two columns side by side when the window is wide enough (`useTwoColumns`), otherwise the
 * same pieces one after the other, as on a phone. `left` and `right` are lists of sections;
 * `gap` is the space between sections, and between the columns.
 */
export function Columns({ left, right, gap }: { left: ReactNode; right: ReactNode; gap: number }) {
  const two = useTwoColumns();
  if (!two) {
    return (
      <>
        {left}
        {right}
      </>
    );
  }
  return (
    <View style={[styles.row, { gap }]}>
      <View style={[styles.column, { gap }]}>{left}</View>
      <View style={[styles.column, { gap }]}>{right}</View>
    </View>
  );
}

/** How wide a page with `Columns` gets: a page's width in two columns, a readable one in one. */
export function useColumnsWidth(): number {
  return useTwoColumns() ? PAGE_WIDTH : READABLE_WIDTH;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  // minWidth 0 lets a column shrink below its content's natural width, so long text wraps.
  column: { flex: 1, minWidth: 0 },
});
