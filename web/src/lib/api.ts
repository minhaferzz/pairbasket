import type {
  Category,
  Device,
  ExportBundle,
  MetaResponse,
  PairingCodeInput,
  PairingCodeUpdate,
  ParseResponse,
  Protocol,
  Area,
  Tag,
} from '@pairbasket/shared';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/**
 * Called when the server says this browser isn't signed in (401) on any request but the unlock
 * itself, for example after the API key was rotated elsewhere. The app shows the unlock screen.
 */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  if (!res.ok) {
    // A wrong key on the unlock screen is that screen's error, not a reason to show it again.
    if (res.status === 401 && !url.startsWith('/api/v1/auth/session')) onUnauthorized?.();
    let code = 'HTTP_ERROR';
    let message = `Request failed (${res.status})`;
    let details: Record<string, unknown> | undefined;
    try {
      const body = (await res.json()) as {
        error?: { code?: string; message?: string; details?: Record<string, unknown> };
      };
      if (body.error) {
        code = body.error.code ?? code;
        message = body.error.message ?? message;
        details = body.error.details;
      }
    } catch {
      // ignore non-JSON error
    }
    throw new ApiClientError(res.status, code, message, details);
  }
  // Some answers have no body (204); read them as undefined rather than failing.
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface BackupLogItem {
  id: string;
  kind: string;
  status: string;
  filePath: string | null;
  sizeBytes: number | null;
  createdAt: string;
  errorMessage: string | null;
  /** False once the server has removed the files: only the newest few are kept. */
  available: boolean;
}

export interface SettingsState {
  authMode: 'none' | 'proxy' | 'apikey';
  autoJsonMirror: boolean;
  mirrorLastSyncedAt: string | null;
  mirrorExists: boolean;
  dclLookupEnabled: boolean;
  autoBackupCron: string;
  autoBackupRetention: number;
  hasApiKey: boolean;
  apiKey?: string | null;
}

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

export type TrashedDevice = Device & { deletedAt: string; purgeAt: string };

/** A phone with its own key: made when it connected, revocable on its own. */
export interface PhoneKey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export const api = {
  getMeta: () => request<MetaResponse>('/api/v1/meta'),

  unlock: (apiKey: string) =>
    request<{ ok: true }>('/api/v1/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    }),

  lock: () => request<{ ok: true }>('/api/v1/auth/session', { method: 'DELETE' }),
  /** `protocol` is only a hint for typed digits; scanned QR codes name their own protocol. */
  parsePayload: (payload: string, protocol?: Protocol) =>
    request<ParseResponse>('/api/v1/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(protocol ? { payload, protocol } : { payload }),
    }),

  listDevices: (params?: {
    unsorted?: boolean;
    areaId?: string;
    categoryId?: string;
    tag?: string;
    status?: string;
    q?: string;
  }) => {
    const sp = new URLSearchParams();
    if (params?.unsorted) sp.set('unsorted', 'true');
    if (params?.areaId) sp.set('areaId', params.areaId);
    if (params?.categoryId) sp.set('categoryId', params.categoryId);
    if (params?.tag) sp.set('tag', params.tag);
    if (params?.status) sp.set('status', params.status);
    if (params?.q) sp.set('q', params.q);
    const qs = sp.toString();
    return request<Device[]>(`/api/v1/devices${qs ? `?${qs}` : ''}`);
  },

  createDevice: (data: {
    name?: string | null;
    codes: PairingCodeInput[];
    categoryId?: string | null;
    areaId?: string | null;
    locationDetail?: string | null;
    manufacturer?: string | null;
    model?: string | null;
    serialNumber?: string | null;
    status?: 'active' | 'storage' | 'retired';
    notes?: string | null;
    purchaseDate?: string | null;
    tagNames?: string[];
  }) =>
    request<Device>('/api/v1/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),

  updateDevice: (id: string, data: Record<string, unknown> & { codes?: PairingCodeUpdate[] }) =>
    request<Device>(`/api/v1/devices/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),

  addCode: (deviceId: string, code: PairingCodeInput) =>
    request<Device>(`/api/v1/devices/${deviceId}/codes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(code),
    }),

  /** Folds `sourceIds` into `targetId`; the others go to Trash. Returns the merged device. */
  mergeDevices: (targetId: string, sourceIds: string[]) =>
    request<Device>('/api/v1/devices/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetId, sourceIds }),
    }),

  removeCode: (deviceId: string, codeId: string) =>
    request<Device>(`/api/v1/devices/${deviceId}/codes/${codeId}`, { method: 'DELETE' }),

  deleteDevice: (id: string) => request<{ ok: true }>(`/api/v1/devices/${id}`, { method: 'DELETE' }),

  bulkUpdateDevices: (data: {
    ids: string[];
    areaId?: string | null;
    categoryId?: string | null;
    status?: 'active' | 'storage' | 'retired';
    addTags?: string[];
  }) =>
    request<{ updated: number }>('/api/v1/devices/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),

  bulkDeleteDevices: (ids: string[]) =>
    request<{ deleted: number }>('/api/v1/devices/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }),

  listTrash: () => request<TrashedDevice[]>('/api/v1/trash'),
  restoreDevices: (ids: string[]) =>
    request<{ restored: string[]; conflicts: { id: string; existingDeviceId: string }[] }>('/api/v1/trash/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }),
  purgeTrashedDevice: (id: string) => request<{ ok: true }>(`/api/v1/trash/${id}`, { method: 'DELETE' }),
  emptyTrash: () => request<{ purged: number }>('/api/v1/trash', { method: 'DELETE' }),

  uploadDeviceImage: async (id: string, kind: 'sticker' | 'device', blob: Blob, filename: string) => {
    const fd = new FormData();
    fd.append('file', blob, filename);
    return request<{ ok: boolean; path: string }>(`/api/v1/devices/${id}/images/${kind}`, {
      method: 'POST',
      body: fd,
    });
  },

  deleteDeviceImage: (id: string, kind: 'sticker' | 'device') =>
    request<{ ok: boolean }>(`/api/v1/devices/${id}/images/${kind}`, { method: 'DELETE' }),

  listAreas: () => request<Area[]>('/api/v1/areas'),
  createArea: (data: { name: string }) =>
    request<Area>('/api/v1/areas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  updateArea: (id: string, data: { name: string }) =>
    request<Area>(`/api/v1/areas/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  deleteArea: (id: string) => request<{ ok: true }>(`/api/v1/areas/${id}`, { method: 'DELETE' }),

  listCategories: () => request<Category[]>('/api/v1/categories'),
  createCategory: (data: { name: string }) =>
    request<Category>('/api/v1/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  updateCategory: (id: string, data: { name: string }) =>
    request<Category>(`/api/v1/categories/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  deleteCategory: (id: string) => request<{ ok: true }>(`/api/v1/categories/${id}`, { method: 'DELETE' }),

  listTags: () => request<Tag[]>('/api/v1/tags'),
  /** Renames a tag; onto another tag's name (any case) it merges into that one (`merged`). */
  renameTag: (id: string, name: string) =>
    request<Tag & { merged: boolean }>(`/api/v1/tags/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  deleteTag: (id: string) => request<{ ok: true }>(`/api/v1/tags/${id}`, { method: 'DELETE' }),

  importBundle: (bundle: ExportBundle, opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' }) =>
    request<ImportSummary>(`/api/v1/import?dryRun=${opts.dryRun}&strategy=${opts.strategy}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle),
    }),

  listBackups: () => request<BackupLogItem[]>('/api/v1/backups'),
  runBackupNow: () => request<BackupLogItem>('/api/v1/backups/now', { method: 'POST' }),

  getSettings: () => request<SettingsState>('/api/v1/settings'),
  /** A one-time code for the Connect a phone QR: traded once for a phone key, within minutes. */
  createPairing: () => request<{ code: string; expiresAt: string }>('/api/v1/auth/pairing', { method: 'POST' }),
  /**
   * Ends a pairing code before it's used (the QR was cancelled or closed). `keepalive` lets it
   * go out while the tab is closing.
   */
  endPairing: (code: string) =>
    request<{ ok: true }>(`/api/v1/auth/pairing/${encodeURIComponent(code.split('.')[1] ?? '')}`, {
      method: 'DELETE',
      keepalive: true,
    }),
  /** Phones connected with a key of their own (Settings › Phones). */
  listPhoneKeys: () => request<PhoneKey[]>('/api/v1/auth/devices'),
  revokePhoneKey: (id: string) =>
    request<{ ok: true }>(`/api/v1/auth/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  updateSettings: (data: { dclLookupEnabled?: boolean; rotateApiKey?: boolean; clearApiKey?: boolean }) =>
    request<SettingsState>('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
};
