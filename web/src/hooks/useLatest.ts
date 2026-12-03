import { useLayoutEffect, useRef } from 'react';

/**
 * A ref that holds the latest value, for a timer, a listener or a scan loop that outlives a
 * render and must not restart when the value changes. Updated after rendering (React doesn't
 * allow writing refs during it), before anything a browser event could call runs.
 */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
