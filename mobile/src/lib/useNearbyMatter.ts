import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { BleErrorCode, BleManager, State, type Subscription } from 'react-native-ble-plx';

import { addSighting, advertisementIn, pruneSightings, type Sighting } from '@/lib/nearby';

/**
 * Listening for Matter devices in pairing mode (Find this device). Scans for a minute at a time,
 * and stops when the app leaves the foreground or the screen closes.
 *
 * The scan isn't filtered by service: Matter devices put 0xFFF6 in their service data, not in
 * their list of services, and Android's service filter only looks at the list.
 */

/** How long one listen lasts: a device stays in pairing mode only a few minutes after a reset. */
export const LISTEN_MS = 60_000;

/** `denied`: the permission was refused but can be asked for again; `unauthorized`: only Settings can allow it. */
export type ListenState =
  'starting' | 'listening' | 'stopped' | 'off' | 'denied' | 'unauthorized' | 'unsupported' | { error: string };

/**
 * Asks for what Android needs to scan: from Android 12, Bluetooth scan and connect (ble-plx reads
 * each scanned device's name, which needs connect; both are the one "Nearby devices" prompt);
 * before it, location.
 */
async function androidPermission(): Promise<'granted' | 'denied' | 'unauthorized'> {
  if (Platform.OS !== 'android') return 'granted';
  const wanted =
    Number(Platform.Version) >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(wanted);
  const answers = wanted.map((p) => result[p]);
  if (answers.every((a) => a === PermissionsAndroid.RESULTS.GRANTED)) return 'granted';
  // Refused for good: Android won't show the prompt again, so only Settings can allow it.
  return answers.includes(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? 'unauthorized' : 'denied';
}

/**
 * The one Bluetooth manager. ble-plx shares a single instance however often it's constructed, so
 * it's made once, on first use (iOS then asks for Bluetooth only when Find this device opens), and
 * never destroyed: a screen closing and another opening would otherwise destroy the new one's.
 */
let shared: BleManager | null = null;
const bleManager = () => (shared ??= new BleManager());

export function useNearbyMatter() {
  // False once the screen has closed, so a listen still starting doesn't scan after it.
  const open = useRef(true);
  const [state, setState] = useState<ListenState>('starting');
  const stateRef = useRef<ListenState>(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const [sightings, setSightings] = useState<readonly Sighting[]>([]);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Which listen is current: stopping or listening again bumps it, so a start still awaiting
  // permission or Bluetooth gives up instead of scanning after it.
  const run = useRef(0);
  // Ends a wait for Bluetooth's state, so its listener doesn't outlive the listen.
  const endWait = useRef<(() => void) | null>(null);
  // The listen whose scan was started last.
  const scanOwner = useRef(0);

  const clear = useCallback(() => {
    run.current += 1;
    endWait.current?.();
    if (stopTimer.current) clearTimeout(stopTimer.current);
    stopTimer.current = null;
  }, []);

  const stop = useCallback(
    (next: ListenState = 'stopped') => {
      clear();
      void shared?.stopDeviceScan().catch(() => undefined);
      setState((s) => (s === 'listening' || s === 'starting' ? next : s));
    },
    [clear]
  );

  /** Waits until Bluetooth knows its state; null when the wait was ended first. */
  const settledState = useCallback(
    (ble: BleManager) =>
      new Promise<State | null>((resolve) => {
        let done = false;
        let sub: Subscription | undefined;
        const finish = (s: State | null) => {
          if (done) return;
          done = true;
          sub?.remove();
          endWait.current = null;
          resolve(s);
        };
        endWait.current = () => finish(null);
        sub = ble.onStateChange((s) => {
          if (s !== State.Unknown && s !== State.Resetting) finish(s);
        }, true);
        if (done) sub.remove();
      }),
    []
  );

  /** Asks for permission, waits for Bluetooth, then scans. Throws what Bluetooth refuses. */
  const start = useCallback(async () => {
    const token = run.current;
    const stale = () => token !== run.current || !open.current;
    const permission = await androidPermission();
    if (stale()) return;
    if (permission !== 'granted') {
      setState(permission);
      return;
    }
    const ble = bleManager();
    const bluetooth = await ble.state();
    if (stale()) return;
    if (bluetooth === State.Unknown || bluetooth === State.Resetting) {
      // iOS reports Unknown until it has asked; wait for the answer.
      const answered = await settledState(ble);
      if (answered === null || stale()) return;
      if (answered !== State.PoweredOn) {
        setState(stateFor(answered));
        return;
      }
    } else if (bluetooth !== State.PoweredOn) {
      setState(stateFor(bluetooth));
      return;
    }
    setSightings([]);
    scanOwner.current = token;
    await ble.startDeviceScan(null, { allowDuplicates: true }, (error, device) => {
      if (stale()) return;
      if (error) {
        console.warn('Find this device: scan failed', error);
        stop({ error: reasonOf(error) });
        return;
      }
      const advertisement = advertisementIn(device?.serviceData);
      if (!device || !advertisement) return;
      const sighting: Sighting = {
        id: device.id,
        advertisement,
        rssi: device.rssi ?? -100,
        localName: device.localName ?? device.name ?? null,
        lastSeen: Date.now(),
      };
      setSightings((list) => addSighting(list, sighting));
    });
    if (stale()) {
      // Stopped while the scan was starting: stop it now, unless a newer listen has started its own.
      if (scanOwner.current === token) void ble.stopDeviceScan().catch(() => undefined);
      return;
    }
    setState('listening');
    stopTimer.current = setTimeout(() => stop(), LISTEN_MS);
  }, [settledState, stop]);

  const listen = useCallback(async () => {
    // Ends any listen before it, including one still starting (a double tap starts only one).
    clear();
    const token = run.current;
    await shared?.stopDeviceScan().catch(() => undefined);
    if (token !== run.current) return;
    setState('starting');
    try {
      await start();
    } catch (err) {
      if (scanOwner.current === token) void shared?.stopDeviceScan().catch(() => undefined);
      // ble-plx's message for an unmapped error only says to read `reason`, which has the detail.
      console.warn('Find this device: couldn’t listen', err);
      if (token === run.current) setState({ error: reasonOf(err) });
    }
  }, [clear, start]);

  // Listen on open; stop on close.
  useEffect(() => {
    open.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- listening on open is the point of the screen
    void listen();
    return () => {
      open.current = false;
      clear();
      void shared?.stopDeviceScan().catch(() => undefined);
    };
  }, [clear, listen]);

  // Stop in the background: iOS stops an unfiltered scan there anyway. Not when only inactive,
  // as under iOS's own Bluetooth prompt or Control Center. Re-check on return if Settings may
  // have granted permission or turned Bluetooth back on.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') stop();
      else if (s === 'active' && (stateRef.current === 'unauthorized' || stateRef.current === 'off')) {
        void listen();
      }
    });
    return () => sub.remove();
  }, [stop, listen]);

  // Forget devices that went quiet, even when nothing else is heard.
  useEffect(() => {
    if (state !== 'listening') return;
    const timer = setInterval(() => setSightings((list) => pruneSightings(list, Date.now())), 3_000);
    return () => clearInterval(timer);
  }, [state]);

  return { state, sightings, listen, stop };
}

/** What went wrong: a BleError's `reason` when it has one, its message otherwise. */
function reasonOf(err: unknown): string {
  // Android allows only a few scan starts every 30 seconds per app; closing and reopening the
  // screen quickly runs into it, and it reports itself as a failed start.
  if ((err as { errorCode?: unknown } | null)?.errorCode === BleErrorCode.ScanStartFailed) {
    return 'Bluetooth wouldn’t start listening just now, which happens after starting it a few times in a row. Wait half a minute, then try again.';
  }
  const reason = (err as { reason?: unknown } | null)?.reason;
  if (typeof reason === 'string' && reason) return reason;
  return err instanceof Error && err.message ? err.message : 'Couldn’t start listening.';
}

function stateFor(s: State): ListenState {
  return s === State.Unauthorized ? 'unauthorized' : s === State.Unsupported ? 'unsupported' : 'off';
}
