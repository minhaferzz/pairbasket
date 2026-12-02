import type {
  Area,
  Category,
  Device,
  MetaResponse,
  PairingCodeInput,
  PairingCodeUpdate,
  ParseResponse,
  Protocol,
  PullResponse,
  SyncOp,
  SyncOpResult,
  Tag,
} from '@pairbasket/shared';

/** Where PairBasket is and the key that opens it, from the web app's "Connect a mobile app" QR. */
export interface Connection {
  /** The home (LAN) address: tried first. */
  serverUrl: string;
  apiKey: string;
  /** An address that works away from home, such as Tailscale (100.x or *.ts.net). */
  awayUrl?: string | null;
}

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/** The server couldn't be reached at all (offline, wrong address, server down). */
export class NetworkError extends Error {
  constructor(message = 'Couldn’t reach PairBasket.') {
    super(message);
    this.name = 'NetworkError';
  }
}

/** Fields a device can be created or edited with, matching the server's schemas. */
export interface DeviceFields {
  name?: string | null;
  categoryId?: string | null;
  areaId?: string | null;
  locationDetail?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  status?: Device['status'];
  notes?: string | null;
  purchaseDate?: string | null;
  tagNames?: string[];
}

/** A device in the server's Trash, with when it was deleted and when it goes for good. */
export type TrashedDevice = Device & { deletedAt: string; purgeAt: string };

export type CreateDeviceInput = DeviceFields & { codes: PairingCodeInput[] };
export type UpdateDeviceInput = DeviceFields & { codes?: PairingCodeUpdate[] };

/** Changes for several devices at once. Fields left out stay as they are; tags are added, never removed. */
export interface BulkUpdateInput {
  areaId?: string | null;
  categoryId?: string | null;
  status?: Device['status'];
  addTags?: string[];
}

/** Devices put back from Trash, and those refused because a live device now has their code. */
export interface RestoreResult {
  restored: string[];
  conflicts: { id: string; existingDeviceId: string }[];
}

const TIMEOUT_MS = 8000;

/**
 * Accepts what people type or what the QR carries: a bare host, a host and port, or a full
 * URL. Adds http:// when no scheme is given and drops any trailing slash or path.
 */
export function normalizeServerUrl(input: string): string {
  let url = input.trim();
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  const parsed = new URL(url);
  return `${parsed.protocol}//${parsed.host}`;
}

// .ts.net is Tailscale MagicDNS: traffic there is already encrypted end to end by WireGuard.
const PRIVATE_SUFFIXES = ['.local', '.lan', '.home', '.home.arpa', '.internal', '.ts.net'];

/**
 * Whether a host is on the home network (or a Tailscale address): private IPv4 ranges,
 * 100.64.0.0/10, IPv6 local ranges, `localhost`, single-label names and local suffixes.
 */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || (!host.includes('.') && !host.includes(':'))) return true;
  if (PRIVATE_SUFFIXES.some((s) => host.endsWith(s))) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (host.includes(':')) return host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  return false;
}

/**
 * Plain http:// only to the home network: anywhere else the key would cross the internet
 * unencrypted. Throws with an explanation.
 */
export function assertSafeUrl(serverUrl: string): void {
  const url = new URL(serverUrl);
  if (url.protocol === 'http:' && !isPrivateHost(url.hostname)) {
    throw new Error(
      `${url.host} is outside your home network, so it needs https://. Plain http would send your key unencrypted.`
    );
  }
}

export function assertSafeConnection(connection: Connection): void {
  assertSafeUrl(connection.serverUrl);
  if (connection.awayUrl) assertSafeUrl(connection.awayUrl);
}

/**
 * Reads the web app's connection QR: `{"serverUrl":"http://…","apiKey":"…"}`. Returns null
 * for anything else, such as a pairing code scanned by mistake.
 */
export function parseConnectionQr(data: string): Connection | null {
  try {
    const value = JSON.parse(data) as Partial<Connection>;
    if (typeof value.serverUrl !== 'string' || typeof value.apiKey !== 'string') return null;
    if (!value.apiKey.trim()) return null;
    const away = typeof value.awayUrl === 'string' && value.awayUrl.trim() ? normalizeServerUrl(value.awayUrl) : null;
    return { serverUrl: normalizeServerUrl(value.serverUrl), apiKey: value.apiKey.trim(), awayUrl: away };
  } catch {
    return null;
  }
}

/**
 * A connection from a `pairbasket://connect?server=…&code=…` link: the web app's Connect a
 * phone, opened on the phone itself. Any web page can open such a link, so it carries only a
 * one-time pairing code (never a key), and the app asks before connecting. Null when the link
 * isn't one.
 */
export function parseConnectionLink(params: { server?: unknown; code?: unknown }): Connection | null {
  const { server, code } = params;
  if (typeof server !== 'string' || typeof code !== 'string') return null;
  const pairing = code.trim();
  if (!/^pbp\.[^.\s]+\.[^.\s]+$/.test(pairing)) return null;
  if (!/^https?:\/\//i.test(server.trim())) return null;
  try {
    return { serverUrl: normalizeServerUrl(server), apiKey: pairing, awayUrl: null };
  } catch {
    return null;
  }
}

/** The server-wide settings the phone shows, as in the web app's Settings (a subset of the response). */
export interface ServerSettings {
  dclLookupEnabled: boolean;
  hasApiKey: boolean;
  /** When automatic backups run (cron), and how many are kept. Set on the container. */
  autoBackupCron: string;
  autoBackupRetention: number;
}

/** One entry in the server's backup log (Settings › Backups). */
export interface BackupLogItem {
  id: string;
  kind: string;
  status: string;
  sizeBytes: number | null;
  createdAt: string;
  errorMessage: string | null;
  /** False once the server has removed the files: only the newest few are kept. */
  available: boolean;
}

/** What a restore did, or would do (a dry run). */
export interface ImportSummary {
  dryRun: boolean;
  strategy: 'skip' | 'overwrite';
  totalInFile: number;
  added: number;
  updated: number;
  skipped: number;
  restored: number;
  invalid: number;
  areasCreated: number;
  categoriesCreated: number;
}

export function createApi(connection: Connection, fetchImpl: typeof fetch = fetch) {
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetchImpl(`${connection.serverUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${connection.apiKey}`,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
      });
    } catch {
      throw new NetworkError();
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let code = 'HTTP_ERROR';
      let message = `Request failed (${res.status})`;
      let details: Record<string, unknown> = {};
      try {
        const body = (await res.json()) as {
          error?: { code?: string; message?: string; details?: Record<string, unknown> };
        };
        code = body.error?.code ?? code;
        message = body.error?.message ?? message;
        details = body.error?.details ?? {};
      } catch {
        // not JSON
      }
      throw new ApiClientError(res.status, code, message, details);
    }
    return (await res.json()) as T;
  }

  const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

  return {
    getMeta: () => request<MetaResponse>('/api/v1/meta'),
    listDevices: (updatedSince?: string) =>
      request<Device[]>(`/api/v1/devices${updatedSince ? `?updatedSince=${encodeURIComponent(updatedSince)}` : ''}`),
    listAreas: () => request<Area[]>('/api/v1/areas'),
    listCategories: () => request<Category[]>('/api/v1/categories'),
    listTags: () => request<Tag[]>('/api/v1/tags'),
    parse: (payload: string, protocol?: Protocol) =>
      request<ParseResponse>('/api/v1/parse', json('POST', { payload, protocol })),
    createDevice: (input: CreateDeviceInput) => request<Device>('/api/v1/devices', json('POST', input)),
    updateDevice: (id: string, input: UpdateDeviceInput) =>
      request<Device>(`/api/v1/devices/${id}`, json('PATCH', input)),
    addCode: (id: string, code: PairingCodeInput) => request<Device>(`/api/v1/devices/${id}/codes`, json('POST', code)),
    deleteDevice: (id: string) => request<{ ok: true }>(`/api/v1/devices/${id}`, { method: 'DELETE' }),
    listTrash: () => request<TrashedDevice[]>('/api/v1/trash'),
    restoreDevice: (id: string) => request<Device>(`/api/v1/trash/${id}/restore`, { method: 'POST' }),
    purgeDevice: (id: string) => request<{ ok: true }>(`/api/v1/trash/${id}`, { method: 'DELETE' }),
    emptyTrash: () => request<{ purged: number }>('/api/v1/trash', { method: 'DELETE' }),
    bulkUpdateDevices: (ids: string[], changes: BulkUpdateInput) =>
      request<{ updated: number }>('/api/v1/devices/bulk', json('POST', { ids, ...changes })),
    bulkDeleteDevices: (ids: string[]) =>
      request<{ deleted: number }>('/api/v1/devices/bulk-delete', json('POST', { ids })),
    restoreDevices: (ids: string[]) => request<RestoreResult>('/api/v1/trash/restore', json('POST', { ids })),
    mergeDevices: (targetId: string, sourceIds: string[]) =>
      request<Device>('/api/v1/devices/merge', json('POST', { targetId, sourceIds })),
    createArea: (name: string) => request<Area>('/api/v1/areas', json('POST', { name })),
    createCategory: (name: string) => request<Category>('/api/v1/categories', json('POST', { name })),
    renameArea: (id: string, name: string) => request<Area>(`/api/v1/areas/${id}`, json('PATCH', { name })),
    deleteArea: (id: string) => request<{ ok: true }>(`/api/v1/areas/${id}`, { method: 'DELETE' }),
    renameCategory: (id: string, name: string) =>
      request<Category>(`/api/v1/categories/${id}`, json('PATCH', { name })),
    deleteCategory: (id: string) => request<{ ok: true }>(`/api/v1/categories/${id}`, { method: 'DELETE' }),
    /** Renaming onto another tag's name merges the two; `merged` says which happened. */
    renameTag: (id: string, name: string) =>
      request<Tag & { merged: boolean }>(`/api/v1/tags/${id}`, json('PATCH', { name })),
    deleteTag: (id: string) => request<{ ok: true }>(`/api/v1/tags/${id}`, { method: 'DELETE' }),
    getSettings: () => request<ServerSettings>('/api/v1/settings'),
    listBackups: () => request<BackupLogItem[]>('/api/v1/backups'),
    runBackupNow: () => request<BackupLogItem>('/api/v1/backups/now', { method: 'POST' }),
    importBundle: (bundle: unknown, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }) =>
      request<ImportSummary>(`/api/v1/import?dryRun=${opts.dryRun}&strategy=${opts.strategy}`, json('POST', bundle)),
    /** A server address and the headers that open it, for a file the phone downloads itself. */
    authorized: (path: string) => ({
      url: `${connection.serverUrl}${path}`,
      headers: { Authorization: `Bearer ${connection.apiKey}` },
    }),
    /** Sends the phone's changes; each gets an answer. `dryRun` keeps nothing (the connect preview). */
    syncPush: (body: { clientId: string; ops: SyncOp[] }, dryRun = false) =>
      request<{ results: SyncOpResult[] }>(`/api/v1/sync/push${dryRun ? '?dryRun=true' : ''}`, json('POST', body)),
    /** What changed on the server after `since`, a page at a time. */
    syncPull: (since: number, limit: number) =>
      request<PullResponse>(`/api/v1/sync/pull?since=${since}&limit=${limit}`),
    /**
     * Asks for a key of this phone's own, with a pairing code from the web app's QR (which it
     * uses up) or the main key, so the phone can be cut off on its own in the web app.
     */
    createPhoneKey: (name: string) =>
      request<{ id: string; token: string }>('/api/v1/auth/devices', json('POST', { name })),
    /** Revokes this phone's own key: after connecting, then cancelling. */
    revokePhoneKey: (id: string) =>
      request<{ ok: true }>(`/api/v1/auth/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    /** Removes a device's sticker photo on the server. A device it doesn't have is fine. */
    async deletePhoto(deviceId: string): Promise<void> {
      try {
        await request<{ ok: true }>(`/api/v1/devices/${encodeURIComponent(deviceId)}/images/sticker`, {
          method: 'DELETE',
        });
      } catch (err) {
        if (!(err instanceof ApiClientError && err.status === 404)) throw err;
      }
    },
  };
}

export type Api = ReturnType<typeof createApi>;
