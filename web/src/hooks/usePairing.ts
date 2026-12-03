import type { PhoneKey } from '@pairbasket/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';

/**
 * Connect a phone: a one-time pairing code, shown as a QR until a phone uses it. While it's up,
 * the phones are polled for the one that connects, and the QR is dropped when it runs out. The
 * code is ended on the server when the QR goes away unused (cancelled, the component that shows
 * it unmounted when Phones is left, the tab closed), so it stops working now rather than in 10
 * minutes.
 */
export function usePairing({
  phones,
  onPhones,
  onConnected,
}: {
  phones: PhoneKey[] | null;
  onPhones: (phones: PhoneKey[]) => void;
  onConnected: (name: string) => void;
}) {
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string; phonesBefore: number } | null>(null);
  const [expired, setExpired] = useState(false);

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

  const start = useCallback(async () => {
    const made = await api.createPairing();
    setExpired(false);
    setPairing({ ...made, phonesBefore: phones?.length ?? 0 });
  }, [phones]);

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

  // While the QR is up, watch for the phone that uses it, and for the QR running out.
  const latest = useRef({ onPhones, onConnected });
  useEffect(() => {
    latest.current = { onPhones, onConnected };
  });
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => {
      if (Date.now() > Date.parse(pairing.expiresAt)) {
        setExpired(true);
        setPairing(null);
        return;
      }
      api.listPhoneKeys().then(
        (list) => {
          latest.current.onPhones(list);
          if (list.length > pairing.phonesBefore) {
            setPairing(null);
            latest.current.onConnected(list[0]?.name ?? 'The phone');
          }
        },
        () => undefined
      );
    }, 2000);
    return () => clearInterval(timer);
  }, [pairing]);

  return { code: pairing?.code ?? null, expired, start, cancel };
}
