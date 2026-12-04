import { ApiClientError } from '@pairbasket/shared';

import { NetworkError, assertSafeConnection, normalizeServerUrl, type Api, type Connection } from './api';
import type { LocalVault } from './localVault';
import { isPhoneKey, phoneKeyParts, type FindResult, type Route } from './route';
import type { MergePreview, SyncTransport } from './syncEngine';
import { here } from './hardware';

/** Thrown by what only a server can do (its backups, its settings) while none is connected. */
export class NeedsServerError extends Error {
  constructor() {
    super('That needs a PairBasket server. Connect one in Settings.');
    this.name = 'NeedsServerError';
  }
}

/** Something answered but couldn't prove it holds the key: not this vault, or a rotated key. */
export class UnrecognizedServerError extends Error {
  constructor() {
    super(
      'Something answered at PairBasket’s address, but it isn’t your PairBasket, or the key doesn’t match anymore.'
    );
    this.name = 'UnrecognizedServerError';
  }
}

/** The server answered but is older than this app (no key proof, or no sync). */
export class OutdatedServerError extends Error {
  constructor() {
    super(
      `Your PairBasket server needs updating before this app can sync with it. Your codes are safe on this ${here()}.`
    );
    this.name = 'OutdatedServerError';
  }
}

/** This phone's own key was revoked in the web app (Settings › Phones). */
export class KeyRevokedError extends Error {
  constructor() {
    super(
      `This ${here()} was disconnected from PairBasket in the web app. Your codes are safe on this ${here()}; connect it again to sync.`
    );
    this.name = 'KeyRevokedError';
  }
}

/** Why no address could be used: a revoked key, an old server, the wrong server or key, or no answer. */
export function notFoundError(found: Pick<FindResult, 'outdated' | 'unrecognized' | 'revoked'>): Error {
  if (found.revoked) return new KeyRevokedError();
  if (found.outdated) return new OutdatedServerError();
  if (found.unrecognized) return new UnrecognizedServerError();
  return new NetworkError();
}

/** Whether an error means this phone's key was revoked in the web app. */
export const isRevokedError = (err: unknown) =>
  err instanceof KeyRevokedError || (err instanceof ApiClientError && err.code === 'KEY_REVOKED');

/** The server's sync endpoints, as the sync engine calls them. */
export const transportFor = (api: Api): SyncTransport => ({
  push: (body, dryRun) => api.syncPush(body, dryRun),
  pull: (since, limit) => api.syncPull(since, limit),
});

/** What checking a newly entered address found. */
export type AddressCheck = 'verified' | 'unreachable' | 'unrecognized' | 'outdated' | 'revoked' | 'removed';

/** What connecting a server will do: shown before anything is sent. */
export interface ConnectPlan {
  connection: Connection;
  /** Devices on the server now. */
  serverDevices: number;
  /** When this phone has devices of its own: what merging the two vaults would do. */
  merge: MergePreview | null;
  /** The server's vault id. */
  vaultId: string;
  /**
   * Connecting again to the vault this phone already syncs with (its key was revoked): only
   * the key changes. Unsent changes are kept and go at the next sync; there's nothing to merge.
   */
  again: boolean;
}

export interface SessionDeps {
  /** Finds the address where the vault proves itself (lib/route.ts, findServer). */
  findServer: (connection: Connection) => Promise<FindResult>;
  createApi: (connection: Connection) => Api;
  saveConnection: (connection: Connection) => Promise<void>;
  clearConnection: () => Promise<void>;
  /** What this phone is called in the web app's Settings › Phones. */
  phoneName: string;
}

export interface SessionState {
  connection: Connection | null;
  /** Where the server was last reached: the home or the away address. Null when unreachable. */
  route: Route | null;
  /** Whether the server was last reached. Null until the first attempt, and with no server. */
  online: boolean | null;
  /** This phone's key was revoked in the web app: it can connect again with a new QR. */
  revoked: boolean;
}

/**
 * This phone's link to a PairBasket server: the connection and its key, which address
 * answers, and connecting, connecting again, changing addresses and disconnecting. The key is
 * only ever sent to an address that has proved it holds it. Plain TypeScript, so it can be
 * tested against a server in memory (test/harness.ts).
 */
export class ServerSession {
  private current: SessionState;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly deps: SessionDeps,
    connection: Connection | null
  ) {
    this.current = { connection, route: null, online: null, revoked: false };
  }

  get state(): SessionState {
    return this.current;
  }

  get connection(): Connection | null {
    return this.current.connection;
  }

  /** Calls `listener` after each change to the state. Returns a function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(change: Partial<SessionState>): void {
    this.current = { ...this.current, ...change };
    this.listeners.forEach((l) => l());
  }

  /**
   * The API at the address where the server proved itself. `fresh` looks again (each sync
   * does, so moving between home and away is picked up); otherwise the last one is reused.
   */
  async api({ fresh = false }: { fresh?: boolean } = {}): Promise<Api> {
    const c = this.current.connection;
    if (!c) throw new NeedsServerError();
    let route = this.current.route;
    if (fresh || !route) {
      const found = await this.deps.findServer(c);
      if (!found.route) {
        const err = notFoundError(found);
        // "Offline" only when nothing answered; an old or different server did answer.
        this.set({ route: null, online: !(err instanceof NetworkError) });
        throw err;
      }
      route = found.route;
      if (route.name !== this.current.route?.name || route.url !== this.current.route?.url) this.set({ route });
    }
    return this.deps.createApi({ ...c, serverUrl: route.url });
  }

  /** The server answered a sync. */
  markReached(): void {
    if (this.current.online !== true || this.current.revoked) this.set({ online: true, revoked: false });
  }

  /** A sync failed: offline, or the key was revoked. Other failures leave the link as it was. */
  markFailed(err: unknown): void {
    if (err instanceof NetworkError) this.set({ online: false, route: null });
    else this.set({ revoked: isRevokedError(err) });
  }

  /**
   * Trades a pairing code from the web app's QR, or the main key, for a key of this phone's
   * own, named after the phone, so it can be revoked on its own. A server from before phone
   * keys keeps the main key.
   */
  private async withPhoneKey(api: Api, connection: Connection): Promise<Connection> {
    if (isPhoneKey(connection.apiKey)) return connection;
    try {
      const { token } = await api.createPhoneKey(this.deps.phoneName);
      return { ...connection, apiKey: token };
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) return connection;
      throw err;
    }
  }

  /**
   * Connected with the main key (before phone keys, or a server that was older): swaps it for
   * this phone's own key, quietly. Returns the API with the key to use from now on.
   */
  async ensurePhoneKey(api: Api): Promise<Api> {
    const c = this.current.connection;
    if (!c || isPhoneKey(c.apiKey)) return api;
    const next = await this.withPhoneKey(api, c).catch(() => c);
    if (next === c) return api;
    await this.deps.saveConnection(next);
    this.set({ connection: next });
    return this.deps.createApi({ ...next, serverUrl: this.current.route?.url ?? next.serverUrl });
  }

  /** Checks a server and, when this phone has devices, previews merging the two vaults. */
  async prepareConnect(next: Connection, local: LocalVault): Promise<ConnectPlan> {
    assertSafeConnection(next);
    if (this.current.connection && !this.current.revoked)
      throw new Error(`This ${here()} already syncs with a server. Stop syncing first.`);
    const found = await this.deps.findServer(next);
    if (!found.route) {
      // The server doesn't know a pairing code once it's used or has run out.
      if (found.revoked && next.apiKey.startsWith('pbp.')) {
        throw new ApiClientError(401, 'PAIRING_EXPIRED', 'That QR has expired or was already used.', {});
      }
      throw notFoundError(found);
    }
    // The pairing code (or main key) is traded for this phone's own key first: a pairing code
    // opens nothing else, and the preview below needs to read the server.
    const at = (c: Connection) => this.deps.createApi({ ...c, serverUrl: found.route!.url });
    const connection = await this.withPhoneKey(at(next), next);
    const api = at(connection);
    const meta = await api.getMeta();
    // Connecting again to the same vault: just the new key, nothing to merge.
    if (this.current.connection && meta.vaultId && meta.vaultId === local.sync.vaultId) {
      return { connection, serverDevices: meta.deviceCount, merge: null, vaultId: meta.vaultId, again: true };
    }
    const hasDevices = local.store.listDevices().length + local.store.listTrash().length > 0;
    let merge: MergePreview | null = null;
    if (hasDevices) {
      try {
        merge = await local.sync.previewMerge(local.store, transportFor(api));
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 404) throw new OutdatedServerError();
        throw err;
      }
    }
    return { connection, serverDevices: meta.deviceCount, merge, vaultId: meta.vaultId, again: false };
  }

  /** Not connecting after all: the key made for this phone while checking is revoked. */
  async cancelConnect(plan: ConnectPlan): Promise<void> {
    const key = phoneKeyParts(plan.connection.apiKey);
    if (!key || !isPhoneKey(plan.connection.apiKey)) return;
    const found = await this.deps.findServer(plan.connection).catch(() => null);
    if (!found?.route) return;
    await this.deps
      .createApi({ ...plan.connection, serverUrl: found.route.url })
      .revokePhoneKey(key.id)
      .catch(() => undefined);
  }

  /**
   * Connects the server from a plan. Connecting again to the same vault keeps this phone's
   * addresses and unsent changes; another vault (or the first) starts sync with everything on
   * the phone. The caller syncs next.
   */
  async connect(plan: ConnectPlan, local: LocalVault): Promise<void> {
    // This phone gets its own key; the main key from the QR isn't kept.
    const found = await this.deps.findServer(plan.connection);
    if (!found.route) throw notFoundError(found);
    let connection = await this.withPhoneKey(
      this.deps.createApi({ ...plan.connection, serverUrl: found.route.url }),
      plan.connection
    );
    const previous = this.current.connection;
    if (plan.again && previous) {
      // The same vault: keep the addresses set on this phone, with the new key, unless
      // neither answers now; then the address the QR came from.
      const kept: Connection = { ...previous, apiKey: connection.apiKey };
      const reachable = await this.deps.findServer(kept).catch(() => null);
      connection = reachable?.route ? kept : { ...connection, awayUrl: previous.awayUrl };
      await this.deps.saveConnection(connection);
    } else {
      // Another vault (or the first): this phone's records go to the server first; then
      // everything comes back merged. A previous server's unsent changes are part of that.
      if (previous) {
        local.sync.stop();
        local.photos.stop();
      }
      await this.deps.saveConnection(connection);
      const s = local.store;
      local.sync.begin(
        s,
        s.listDevices().length + s.listTrash().length + s.listAreas().length + s.listTags().length > 0
      );
      local.photos.begin();
    }
    local.sync.vaultId = plan.vaultId;
    this.set({ connection, route: null, revoked: false });
  }

  /**
   * Changes the home address or sets/clears the away address, saving it even if it can't be
   * checked from here (the key still only goes to an address that proves itself), and says
   * what the check found. The caller syncs next.
   */
  async setAddress(which: 'home' | 'away', url: string | null): Promise<AddressCheck> {
    const c = this.current.connection;
    if (!c) throw new NeedsServerError();
    const value = url?.trim() ? normalizeServerUrl(url) : null;
    if (which === 'home' && !value) throw new Error('The home address can’t be empty.');
    const next: Connection = which === 'home' ? { ...c, serverUrl: value! } : { ...c, awayUrl: value };
    assertSafeConnection(next);
    // Check just this address. Saved either way: until it proves itself it's never sent the key.
    let check: AddressCheck = 'removed';
    let revoked = this.current.revoked;
    if (value) {
      const found = await this.deps.findServer({ serverUrl: value, apiKey: c.apiKey });
      // Your PairBasket answered but says this phone's key was revoked: say that, not
      // "couldn't be checked", and show Settings' Connect again.
      if (found.revoked) revoked = true;
      check = found.route
        ? 'verified'
        : found.revoked
          ? 'revoked'
          : found.outdated
            ? 'outdated'
            : found.unrecognized
              ? 'unrecognized'
              : 'unreachable';
    }
    await this.deps.saveConnection(next);
    this.set({ connection: next, route: null, revoked });
    return check;
  }

  /** Stops syncing: removes the server's key; the vault stays on the phone. */
  async disconnect(local: LocalVault): Promise<void> {
    await this.deps.clearConnection();
    local.sync.stop();
    local.photos.stop();
    this.set({ connection: null, route: null, online: null, revoked: false });
  }
}
