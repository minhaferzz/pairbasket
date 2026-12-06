import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as PhoneInfo from 'expo-device';
import { addNetworkStateListener } from 'expo-network';
import { openDatabaseSync } from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { createApi, type Connection } from './lib/api';
import { lookupDcl } from './lib/dcl';
import { clearExports } from './lib/exportFiles';
import { capitalized, here } from './lib/hardware';
import { prepareVaultDb } from './lib/localDb';
import { EMPTY_SNAPSHOT, LocalVault, type ListKind, type VaultSnapshot } from './lib/localVault';
import { openVault } from './lib/openVault';
import { appPhotoFiles, photoTransport } from './lib/photoFiles';
import { findServer, type Route } from './lib/route';
import { ServerSession, type SessionState } from './lib/serverSession';
import { downloadAndShare, shareTextFile } from './lib/serverFiles';
import * as store from './lib/storage';
import { SyncController, type SyncStatus } from './lib/syncController';
import { createVaultActions, type ActionDeps, type VaultActions } from './lib/vaultActions';

export type { ListKind, VaultSnapshot };
export type { CheckedCode } from './lib/vaultActions';
export {
  KeyRevokedError,
  NeedsServerError,
  OutdatedServerError,
  UnrecognizedServerError,
  type AddressCheck,
  type ConnectPlan,
} from './lib/serverSession';

/** `error`: the phone's vault couldn't be opened; `openError` says why, and `retryOpen` tries again. */
type Status = 'loading' | 'ready' | 'error';

/** Whether the phone's vault syncs with a PairBasket server. */
export type VaultMode = 'local' | 'server';

/** The vault and what can be done with it: changes when the vault does, not on every sync. */
type VaultValue = VaultActions & {
  status: Status;
  /** Why the vault couldn't be opened, when `status` is `error`. */
  openError: string | null;
  /** Tries opening the vault again after an error. */
  retryOpen: () => void;
  mode: VaultMode;
  connection: Connection | null;
  snapshot: VaultSnapshot;
  /** Each device's sticker photo on the phone, as a file uri, by device id. */
  photos: Record<string, string>;
  /** Whether new Matter devices get their maker and model from the CSA's list (an app preference). */
  phoneLookup: boolean;
  setPhoneLookup: (on: boolean) => Promise<void>;
};

/** How syncing is going: changes with each sync, so only the screens that show it use it. */
type SyncStatusValue = SyncStatus &
  Pick<SessionState, 'online' | 'revoked'> & {
    /** Where the server was last reached: the home or the away address. Null when unreachable. */
    route: Route | null;
    /** Changes made on this phone that haven't reached the server yet. */
    pendingChanges: number;
  };

const VaultContext = createContext<VaultValue | null>(null);
const SyncStatusContext = createContext<SyncStatusValue | null>(null);

export function useVault(): VaultValue {
  const value = useContext(VaultContext);
  if (!value) throw new Error('useVault must be used inside VaultProvider');
  return value;
}

export function useSyncStatus(): SyncStatusValue {
  const value = useContext(SyncStatusContext);
  if (!value) throw new Error('useSyncStatus must be used inside VaultProvider');
  return value;
}

const routeDeps = {
  fetchImpl: (...args: Parameters<typeof fetch>) => fetch(...args),
  sha256: async (data: Uint8Array) =>
    new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as Uint8Array<ArrayBuffer>)),
  randomBytes: (n: number) => Crypto.getRandomBytes(n),
};

/** The vault once open, with its server session, sync and actions. */
interface Opened {
  local: LocalVault;
  session: ServerSession;
  sync: SyncController;
  actions: VaultActions;
  setPhoneLookup: (on: boolean) => Promise<void>;
}

const notOpen = () => Promise.reject(new Error('The vault isn’t open yet.'));

/**
 * Until the vault is open, every action says so. The screens render only once it's open
 * (app/_layout.tsx), so this is a guard. Making the actions reads nothing from their deps, so
 * their names can be listed without a vault.
 */
const NOT_OPEN = Object.fromEntries(
  Object.keys(createVaultActions({} as ActionDeps)).map((name) => [name, notOpen])
) as unknown as VaultActions;

const NO_SESSION: SessionState = { connection: null, route: null, online: null, revoked: false };
const NO_SYNC: SyncStatus = { syncing: false, lastSyncError: null, lastSyncedAt: null, serverFeatures: null };

export function VaultProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [openError, setOpenError] = useState<string | null>(null);
  const [openAttempt, setOpenAttempt] = useState(0);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [snapshot, setSnapshot] = useState<VaultSnapshot>(EMPTY_SNAPSHOT);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [pendingChanges, setPendingChanges] = useState(0);
  const [session, setSession] = useState<SessionState>(NO_SESSION);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(NO_SYNC);
  const [phoneLookup, setPhoneLookupState] = useState(true);

  // Open the vault. If it can't be (a migration that fails, a full disk), say so with a way to
  // try again, rather than staying on the splash.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // Files shared last time (backups, label images) aren't needed any more.
        clearExports();
        const { local, connection, prefs } = await openVault({
          createLocal: () => {
            const db = openDatabaseSync('vault.db');
            return new LocalVault(
              prepareVaultDb(db),
              (n) => Crypto.getRandomBytes(n),
              (sql) => db.execSync(sql),
              appPhotoFiles()
            );
          },
          loadConnection: store.loadConnection,
          loadPrefs: store.loadPrefs,
        });
        if (cancelled) return;
        let lookup = prefs.lookupMakerModel;
        setPhoneLookupState(lookup);
        const refresh = () => {
          setSnapshot(local.snapshot());
          setPhotos(local.photos.all());
          setPendingChanges(local.sync.pendingCount());
        };
        const serverSession = new ServerSession(
          {
            findServer: (c) => findServer(c, routeDeps),
            createApi: (c) => createApi(c),
            saveConnection: store.saveConnection,
            clearConnection: store.clearConnection,
            phoneName: PhoneInfo.modelName ?? PhoneInfo.deviceName ?? capitalized(here()),
          },
          connection
        );
        const sync = new SyncController({
          local,
          session: serverSession,
          photoTransport,
          onVaultChanged: refresh,
        });
        const actions = createVaultActions({
          local,
          session: serverSession,
          sync,
          refresh,
          lookupNames: (vendorId, productId) => lookupDcl(vendorId, productId),
          phoneLookup: () => lookup,
          downloadAndShare,
          shareText: shareTextFile,
          appVersion: Constants.expoConfig?.version ?? 'mobile',
        });
        // The preference is read by the actions as it is now, not as it was when they were made.
        const setLookup = async (on: boolean) => {
          lookup = on;
          setPhoneLookupState(on);
          await store.savePrefs({ lookupMakerModel: on });
        };
        setSession(serverSession.state);
        setOpened({ local, session: serverSession, sync, actions, setPhoneLookup: setLookup });
        refresh();
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        setOpened(null);
        setOpenError(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [openAttempt]);

  // Follow the session and the sync status as they change.
  useEffect(() => {
    if (!opened) return;
    const offSession = opened.session.subscribe(() => setSession(opened.session.state));
    const offSync = opened.sync.subscribe(() => setSyncStatus(opened.sync.status));
    return () => {
      offSession();
      offSync();
    };
  }, [opened]);

  const retryOpen = useCallback(() => {
    setOpenError(null);
    setStatus('loading');
    setOpenAttempt((n) => n + 1);
  }, []);

  // Sync when connected, when the app comes back to the front, and when the network returns.
  const connected = session.connection !== null;
  useEffect(() => {
    if (!opened || !connected) return;
    // On the next tick, so the vault shows before the first sync's state changes.
    const first = setTimeout(() => void opened.sync.run(), 0);
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void opened.sync.run();
    });
    const netSub = addNetworkStateListener((state) => {
      if (state.isConnected) void opened.sync.run();
    });
    return () => {
      clearTimeout(first);
      appSub.remove();
      netSub.remove();
    };
  }, [opened, connected]);

  const actions = opened?.actions ?? NOT_OPEN;
  const setPhoneLookup = opened?.setPhoneLookup ?? notOpen;
  const vaultValue = useMemo<VaultValue>(
    () => ({
      ...actions,
      status,
      openError,
      retryOpen,
      mode: session.connection ? 'server' : 'local',
      connection: session.connection,
      snapshot,
      photos,
      phoneLookup,
      setPhoneLookup,
    }),
    [actions, setPhoneLookup, status, openError, retryOpen, session.connection, snapshot, photos, phoneLookup]
  );
  const statusValue = useMemo<SyncStatusValue>(
    () => ({
      ...syncStatus,
      online: session.online,
      revoked: session.revoked,
      route: session.route,
      pendingChanges,
    }),
    [syncStatus, session.online, session.revoked, session.route, pendingChanges]
  );

  return (
    <VaultContext.Provider value={vaultValue}>
      <SyncStatusContext.Provider value={statusValue}>{children}</SyncStatusContext.Provider>
    </VaultContext.Provider>
  );
}
