import { useCallback, useState } from 'react';

/**
 * The success or error message at the top of a Settings section. Every action goes through
 * `runAction`, so a failed request always shows here instead of becoming an unhandled
 * rejection.
 */
export function useBanner() {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAction = useCallback(async (fallback: string, fn: () => Promise<void>) => {
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : fallback);
    }
  }, []);

  const clear = useCallback(() => {
    setMessage(null);
    setError(null);
  }, []);

  return { message, error, setMessage, setError, runAction, clear };
}

export type Banner = ReturnType<typeof useBanner>;
