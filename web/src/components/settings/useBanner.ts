import { useCallback, useState } from 'react';

export interface BannerAction {
  label: string;
  onAction: () => void | Promise<void>;
}

/**
 * The success or error message at the top of a Settings section. Every action goes through
 * `runAction`, so a failed request always shows here instead of becoming an unhandled
 * rejection.
 */
export function useBanner() {
  const [message, setMessageState] = useState<string | null>(null);
  const [action, setAction] = useState<BannerAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const setMessage = useCallback((next: string | null, nextAction?: BannerAction | null) => {
    setMessageState(next);
    setAction(nextAction ?? null);
  }, []);

  const runAction = useCallback(async (fallback: string, fn: () => Promise<void>) => {
    setError(null);
    setMessageState(null);
    setAction(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : fallback);
    }
  }, []);

  const clear = useCallback(() => {
    setMessageState(null);
    setAction(null);
    setError(null);
  }, []);

  return { message, action, error, setMessage, setError, runAction, clear };
}

export type Banner = ReturnType<typeof useBanner>;
