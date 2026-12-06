import { ApiClientError } from '@pairbasket/shared';

import { NetworkError, type Api } from './api';
import type { LocalVault } from './localVault';
import type { PhotoTransport } from './photos';
import { KeyRevokedError, OutdatedServerError, transportFor, type ServerSession } from './serverSession';
import { here } from './hardware';

/** A change is synced this long after it's made, so a burst of edits goes in one push. */
export const SYNC_DELAY_MS = 2000;

/** A sync failure in words for Settings and the device list. */
export function describeSyncError(err: unknown): string {
  if (err instanceof NetworkError)
    return `Couldn’t reach PairBasket. Changes are saved on this ${here()} and will sync later.`;
  if (err instanceof ApiClientError && err.code === 'KEY_REVOKED') return new KeyRevokedError().message;
  if (err instanceof ApiClientError && err.status === 401) {
    return `PairBasket didn’t accept this ${here()}’s key. Connect again with a fresh QR from the web app.`;
  }
  // A server from before sync has no sync endpoints.
  if (err instanceof ApiClientError && err.status === 404) return new OutdatedServerError().message;
  return err instanceof Error ? err.message : 'Sync failed.';
}

export interface SyncStatus {
  syncing: boolean;
  lastSyncError: string | null;
  /** When the last sync finished (phone clock). */
  lastSyncedAt: string | null;
  /**
   * What the server can do (its meta's `features`, see SERVER_FEATURES), as of the last sync.
   * Null until a sync has asked, and without a server.
   */
  serverFeatures: readonly string[] | null;
}

export interface SyncDeps {
  local: LocalVault;
  session: ServerSession;
  photoTransport: (api: Api) => PhotoTransport;
  /** The vault changed (records arrived, or Trash emptied): show it. */
  onVaultChanged: () => void;
  delayMs?: number;
  now?: () => Date;
}

/**
 * Runs syncs with the server: one at a time, with a request during a run making it go round
 * once more; a change syncs SYNC_DELAY_MS after it's made, so a burst of edits goes together.
 * Each run finds the server afresh, swaps a main key for this phone's own, pushes and pulls the
 * vault, then the photos. Without a server it only empties expired Trash.
 */
export class SyncController {
  private current: SyncStatus;
  private readonly listeners = new Set<() => void>();
  private running = false;
  private again = false;
  /**
   * Counts requests for a full pull. One that comes in during a run, or a full run that fails,
   * leaves it above the count the last full pull finished, so the next run is full too.
   */
  private fullAsked = 0;
  private fullDone = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: SyncDeps) {
    this.current = {
      syncing: false,
      lastSyncError: null,
      lastSyncedAt: null,
      serverFeatures: deps.local.sync.serverFeatures,
    };
  }

  get status(): SyncStatus {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(change: Partial<SyncStatus>): void {
    this.current = { ...this.current, ...change };
    this.listeners.forEach((l) => l());
  }

  /** Pushes what's waiting and pulls what changed. `full` pulls everything again (after a restore). */
  async run(options: { full?: boolean } = {}): Promise<void> {
    const { local, session } = this.deps;
    if (!session.connection) {
      // Nothing to sync with; Trash still empties on schedule.
      if (local.purgeExpired()) this.deps.onVaultChanged();
      return;
    }
    if (options.full) this.fullAsked += 1;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    this.set({ syncing: true });
    try {
      do {
        this.again = false;
        const api = await session.ensurePhoneKey(await session.api({ fresh: true }));
        // What the server can do, which an update can change; and, for a phone connected before
        // vault ids, its vault id, for connecting again later.
        const meta = await api.getMeta();
        if (!local.sync.vaultId) local.sync.vaultId = meta.vaultId;
        const before = local.sync.serverFeatures;
        const features = meta.features ?? [];
        // Keeping external ids, and not known to before (updated since, or never asked): links
        // made on this phone may be missing there. A full pull brings the server's lists, then the
        // phone sends those missing from them; it never replaces one the server has.
        const catchUp =
          !before?.includes('externalIds') && features.includes('externalIds') ? local.externalIdsSnapshot() : null;
        const asked = this.fullAsked;
        const full = asked > this.fullDone || catchUp !== null;
        const summary = await local.sync.run(transportFor(api), { full });
        if (asked > this.fullDone) this.fullDone = asked;
        if (catchUp && local.sendMissingExternalIds(catchUp) > 0) this.again = true;
        local.sync.serverFeatures = features;
        this.set({ serverFeatures: features });
        session.markReached();
        // Photos after the vault, so new devices are on the server before their photos.
        this.deps.onVaultChanged();
        await local.photos.sync(this.deps.photoTransport(api));
        const refused = summary.refused;
        this.set({
          lastSyncedAt: (this.deps.now?.() ?? new Date()).toISOString(),
          lastSyncError: refused.length
            ? `${refused.length === 1 ? 'A change' : `${refused.length} changes`} couldn’t be saved on PairBasket, so its version was kept: ${refused[0]}`
            : null,
        });
        this.deps.onVaultChanged();
      } while (this.again);
    } catch (err) {
      session.markFailed(err);
      this.set({ lastSyncError: describeSyncError(err) });
      this.deps.onVaultChanged();
    } finally {
      this.running = false;
      this.set({ syncing: false });
    }
  }

  /** Syncs a moment after a change, so a burst of edits goes together. */
  schedule(): void {
    if (!this.deps.session.connection) return;
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, this.deps.delayMs ?? SYNC_DELAY_MS);
  }

  /** Drops a sync scheduled for a change. */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Forgets the last sync: after connecting to a server, or disconnecting. */
  reset({ keepLastSynced = false }: { keepLastSynced?: boolean } = {}): void {
    this.set({
      lastSyncError: null,
      serverFeatures: this.deps.local.sync.serverFeatures,
      ...(keepLastSynced ? {} : { lastSyncedAt: null }),
    });
  }
}
