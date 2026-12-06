import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { lists, usePhoneKeys } from '../lib/queries.js';
import { useLatest } from './useLatest.js';

/**
 * Connect the app: a one-time pairing code, shown as a QR until a phone or tablet uses it. While it's up,
 * the phones list is read every 2 s for the one that connects, and the QR is dropped when it
 * runs out. The code is ended on the server when the QR goes away unused (cancelled, the
 * component that shows it unmounted when Phones is left, the tab closed), so it stops working
 * now rather than in 10 minutes.
 */
export function usePairing({ onConnected }: { onConnected: (name: string) => void }) {
  const queryClient = useQueryClient();
  // `known`: the phones connected when the QR was made, by id; null if the list couldn't be read.
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string; known: string[] | null } | null>(null);
  const [expired, setExpired] = useState(false);
  const phones = usePhoneKeys({ pollEvery: pairing ? 2000 : false }).data ?? null;

  // A phone that wasn't connected before used the code: the QR's done. (Its code is spent, so
  // not ended.) By id, not by count: the list still loading, or a phone disconnected meanwhile,
  // can't pass for one connecting.
  const joined = pairing && pairing.known !== null && phones?.find((p) => !pairing.known!.includes(p.id));
  const [connected, setConnected] = useState<{ name: string } | null>(null);
  if (joined) {
    setPairing(null);
    setConnected({ name: joined.name });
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

  // Still on screen? A code that arrives after Phones was left is ended rather than stranded.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A second click while the code is being made doesn't make (and strand) another one.
  const { mutateAsync: createPairing, isPending: starting } = useMutation({
    mutationFn: async () => {
      // Read fresh phone keys so a recently connected phone isn't mistaken for the one using
      // this new code; if the read fails, skip auto-dismiss rather than guessing against [].
      const before = await queryClient
        .fetchQuery({ ...lists.phoneKeys, staleTime: 0 })
        .then((list) => list.map((p) => p.id))
        .catch(() => null);
      return { ...(await api.createPairing()), known: before };
    },
  });
  const start = useCallback(async () => {
    if (starting) return;
    const made = await createPairing();
    if (!mounted.current) {
      api.endPairing(made.code).catch(() => undefined);
      return;
    }
    setExpired(false);
    setConnected(null);
    setPairing(made);
  }, [starting, createPairing]);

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
