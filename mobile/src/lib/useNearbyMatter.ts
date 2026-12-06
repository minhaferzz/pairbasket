import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { BleErrorCode, BleManager, State } from 'react-native-ble-plx';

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

export type ListenState =
  'starting' | 'listening' | 'stopped' | 'off' | 'unauthorized' | 'unsupported' | { error: string };

/**
 * Asks for what Android needs to scan: from Android 12, Bluetooth scan and connect (ble-plx reads
 * each scanned device's name, which needs connect; both are the one "Nearby devices" prompt);
 * before it, location.
 */
async function androidPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const wanted =
    Number(Platform.Version) >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(wanted);
  return wanted.every((p) => result[p] === PermissionsAndroid.RESULTS.GRANTED);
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
  const [sightings, setSightings] = useState<readonly Sighting[]>([]);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = useCallback((next: ListenState = 'stopped') => {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    stopTimer.current = null;
    void shared?.stopDeviceScan().catch(() => undefined);
    setState((s) => (s === 'listening' || s === 'starting' ? next : s));
  }, []);

  /** Asks for permission, waits for Bluetooth, then scans. Throws what Bluetooth refuses. */
  const start = useCallback(async () => {
    if (!(await androidPermission())) {
      setState('unauthorized');
      return;
    }
    const ble = bleManager();
    const bluetooth = await ble.state();
    if (bluetooth === State.Unknown || bluetooth === State.Resetting) {
      // iOS reports Unknown until it has asked; wait for the answer.
      const answered = await new Promise<State>((resolve) => {
        const sub = ble.onStateChange((s) => {
          if (s !== State.Unknown && s !== State.Resetting) {
            sub.remove();
            resolve(s);
          }
        }, true);
      });
      if (answered !== State.PoweredOn) {
        setState(stateFor(answered));
        return;
      }
    } else if (bluetooth !== State.PoweredOn) {
      setState(stateFor(bluetooth));
      return;
    }
    if (!open.current) return;
    setSightings([]);
    await ble.startDeviceScan(null, { allowDuplicates: true }, async (error, device) => {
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
    setState('listening');
    stopTimer.current = setTimeout(() => stop(), LISTEN_MS);
  }, [stop]);

  const listen = useCallback(async () => {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    stopTimer.current = null;
    await shared?.stopDeviceScan().catch(() => undefined);
    setState('starting');
    try {
      await start();
    } catch (err) {
      // ble-plx's message for an unmapped error only says to read `reason`, which has the detail.
      console.warn('Find this device: couldn’t listen', err);
      setState({ error: reasonOf(err) });
    }
  }, [start]);

  // Listen on open; stop on close.
  useEffect(() => {
    open.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- listening on open is the point of the screen
    void listen();
    return () => {
      open.current = false;
      if (stopTimer.current) clearTimeout(stopTimer.current);
      void shared?.stopDeviceScan().catch(() => undefined);
    };
  }, [listen]);

  // Stop in the background: iOS stops an unfiltered scan there anyway.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') stop();
    });
    return () => sub.remove();
  }, [stop]);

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
