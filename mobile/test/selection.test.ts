import { describe, expect, it, vi } from 'vitest';

import { endSelection, idsFromParam, idsParam, onSelectionEnded } from '../src/lib/selection';

describe('selection', () => {
  it('carries ids through a route param and back', () => {
    expect(idsFromParam(idsParam(['a', 'b']))).toEqual(['a', 'b']);
    expect(idsFromParam(undefined)).toEqual([]);
    expect(idsFromParam('')).toEqual([]);
    expect(idsFromParam(['a,b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('tells the list when a bulk screen has saved, until it stops listening', () => {
    const listener = vi.fn();
    const stop = onSelectionEnded(listener);
    endSelection();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    endSelection();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
