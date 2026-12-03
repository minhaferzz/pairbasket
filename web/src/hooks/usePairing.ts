import { useMutation } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { usePhoneKeys } from '../lib/queries.js';
import { useLatest } from './useLatest.js';

/**
 * Connect a phone: a one-time pairing code, shown as a QR until a phone uses it. While it's up,
 * the phones list is read every 2 s for the one that connects, and the QR is dropped when it
 * runs out. The code is ended on the server when the QR goes away unused (cancelled, the
 * component that shows it unmounted when Phones is left, the tab closed), so it stops working
 * now rather than in 10 minutes.
 */
export function usePairing({ onConnected }: { onConnected: (name: string) => void }) {
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string; phonesBefore: number } | null>(null);
  const [expired, setExpired] = useState(false);
  const phones = usePhoneKeys({ pollEvery: pairing ? 2000 : false }).data ?? null;

  // A new phone in the list used the code: the QR's done. (Its code is spent, so not ended.)
  const [connected, setConnected] = useState<{ name: string } | null>(null);
  if (pairing && phones && phones.length > pairing.phonesBefore) {
    setPairing(null);
    setConnected({ name: phones[0]?.name ?? 'The phone' });
  }
  const latest = useLatest({ onConnected });
  useEffect(() => {
    if (connected) latest.current.onConnected(connected.name);
  }, [connected, latest]);

  // The code on show, for ending it when the QR goes away without a phone using it.
  const code = useRef<string | null>(null);
  useEffect(() => {
    code.current = pairing?.code ?? null;
  }, [pairing]);

  const cancel = useCallback(() => {
    const current = code.current;
    code.current = null;
    setPairing(null);
    if (current) api.endPairing(current).catch(() => undefined);
  }, []);

  // A second click while the code is being made doesn't make (and strand) another one.
  const { mutateAsync: createPairing, isPending: starting } = useMutation({ mutationFn: () => api.createPairing() });
  const start = useCallback(async () => {
    if (starting) return;
    const made = await createPairing();
    setExpired(false);
    setConnected(null);
    setPairing({ ...made, phonesBefore: phones?.length ?? 0 });
  }, [phones, starting, createPairing]);

  // Leaving Phones or Settings (this unmounts), or closing the tab, ends the code too.
  useEffect(() => {
    const end = () => {
      if (code.current) api.endPairing(code.current).catch(() => undefined);
    };
    window.addEventListener('pagehide', end);
    return () => {
      window.removeEventListener('pagehide', end);
      end();
    };
  }, []);

  // The QR runs out after 10 minutes.
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => {
      if (Date.now() > Date.parse(pairing.expiresAt)) {
        setExpired(true);
        setPairing(null);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [pairing]);

  return { code: pairing?.code ?? null, expired, starting, start, cancel };
}
