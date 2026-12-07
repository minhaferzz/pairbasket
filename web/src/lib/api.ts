import {
  readApiResponse,
  type BackupLogItem,
  type ImportSummary,
  type PairingCodeResponse,
  type PhoneKey,
  type RestoreResponse,
  type SettingsResponse,
  type TrashedDevice,
  type Category,
  type Device,
  type ExportBundle,
  type MetaResponse,
  type PairingCodeInput,
  type PairingCodeUpdate,
  type ParseResponse,
  type Protocol,
  type Area,
  type Tag,
  type ScriptDevice,
  type ScriptImportResult,
  type ZWaveJsUiEntry,
  type ZWaveJsUiImportResult,
  type HomeAssistantConnection,
  type HomeAssistantDevicesResponse,
  type HomeAssistantIgnoredRequest,
  type HomeAssistantLinksRequest,
  type HomeAssistantLinksResult,
  type HomeAssistantStatus,
  type HomeAssistantTestResult,
  type ZWaveJsServerEntriesResponse,
  type ZWaveJsServerStatus,
  type ZWaveJsServerSummaryResponse,
} from '@pairbasket/shared';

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
  // A wrong key on the unlock screen is that screen's error, not a reason to show it again.
  if (res.status === 401 && !url.startsWith('/api/v1/auth/session')) onUnauthorized?.();
  return readApiResponse<T>(res);
}

export const api = {
  getMeta: (signal?: AbortSignal) => request<MetaResponse>('/api/v1/meta', { signal }),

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

  listDevices: (
    params?: {
      unsorted?: boolean;
      areaId?: string;
      categoryId?: string;
      tag?: string;
      status?: string;
      q?: string;
    },
    signal?: AbortSignal
  ) => {
    const sp = new URLSearchParams();
    if (params?.unsorted) sp.set('unsorted', 'true');
    if (params?.areaId) sp.set('areaId', params.areaId);
    if (params?.categoryId) sp.set('categoryId', params.categoryId);
    if (params?.tag) sp.set('tag', params.tag);
    if (params?.status) sp.set('status', params.status);
    if (params?.q) sp.set('q', params.q);
    const qs = sp.toString();
    return request<Device[]>(`/api/v1/devices${qs ? `?${qs}` : ''}`, { signal });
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

  listTrash: (signal?: AbortSignal) => request<TrashedDevice[]>('/api/v1/trash', { signal }),
  restoreDevices: (ids: string[]) =>
    request<RestoreResponse>('/api/v1/trash/restore', {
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

  listAreas: (signal?: AbortSignal) => request<Area[]>('/api/v1/areas', { signal }),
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

  listCategories: (signal?: AbortSignal) => request<Category[]>('/api/v1/categories', { signal }),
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

  listTags: (signal?: AbortSignal) => request<Tag[]>('/api/v1/tags', { signal }),
  /** Renames a tag; onto another tag's name (any case) it merges into that one (`merged`). */
  renameTag: (id: string, name: string) =>
    request<Tag & { merged: boolean }>(`/api/v1/tags/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  deleteTag: (id: string) => request<{ ok: true }>(`/api/v1/tags/${id}`, { method: 'DELETE' }),

  /** A dry run says what a restore would do, and changes nothing. */
  importBundle: (
    bundle: ExportBundle,
    opts: { dryRun: boolean; strategy: 'skip' | 'overwrite' },
    signal?: AbortSignal
  ) =>
    request<ImportSummary>(`/api/v1/import?dryRun=${opts.dryRun}&strategy=${opts.strategy}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle),
      signal,
    }),

  /**
   * Z-Wave JS UI's SmartStart list (its exported provisioningEntries.json). A dry run says what
   * would happen to each entry and changes nothing; to import some entries only, send just those.
   */
  importZWaveJsUi: (entries: ZWaveJsUiEntry[], opts: { dryRun: boolean }, signal?: AbortSignal) =>
    request<ZWaveJsUiImportResult>(`/api/v1/import/zwave-js-ui?dryRun=${opts.dryRun}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entries),
      signal,
    }),

  /**
   * A list of devices in the short form scripts send (POST /api/v1/import/devices). A dry run
   * says what would happen to each and changes nothing; to import some only, send just those.
   */
  importDevices: (
    devices: ScriptDevice[],
    opts: { dryRun: boolean; strategy: 'skip' | 'overwrite'; source: string },
    signal?: AbortSignal
  ) =>
    request<ScriptImportResult>(
      `/api/v1/import/devices?${new URLSearchParams({ dryRun: String(opts.dryRun), strategy: opts.strategy, source: opts.source })}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(devices), signal }
    ),

  listBackups: (signal?: AbortSignal) => request<BackupLogItem[]>('/api/v1/backups', { signal }),
  runBackupNow: () => request<BackupLogItem>('/api/v1/backups/now', { method: 'POST' }),

  getSettings: (signal?: AbortSignal) => request<SettingsResponse>('/api/v1/settings', { signal }),
  /** A one-time code for the Connect the app QR: traded once for a phone key, within minutes. */
  createPairing: () => request<PairingCodeResponse>('/api/v1/auth/pairing', { method: 'POST' }),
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
  listPhoneKeys: (signal?: AbortSignal) => request<PhoneKey[]>('/api/v1/auth/devices', { signal }),
  renamePhoneKey: (id: string, name: string) =>
    request<PhoneKey>(`/api/v1/auth/devices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  revokePhoneKey: (id: string) =>
    request<{ ok: true }>(`/api/v1/auth/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  updateSettings: (data: { dclLookupEnabled?: boolean; rotateApiKey?: boolean; clearApiKey?: boolean }) =>
    request<SettingsResponse>('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),

  /** Saves the address and token; a blank token keeps the saved one for the same address. */
  saveHomeAssistant: (connection: HomeAssistantConnection) =>
    request<HomeAssistantStatus>('/api/v1/integrations/home-assistant', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(connection),
    }),
  removeHomeAssistant: () => request<HomeAssistantStatus>('/api/v1/integrations/home-assistant', { method: 'DELETE' }),
  /** Connects with what's sent, or what's saved, and saves nothing. */
  testHomeAssistant: (connection: Partial<HomeAssistantConnection>) =>
    request<HomeAssistantTestResult>('/api/v1/integrations/home-assistant/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(connection),
    }),
  /** Saves the Z-Wave JS server's address; there's no login to save. */
  saveZWaveJsServer: (url: string) =>
    request<ZWaveJsServerStatus>('/api/v1/integrations/zwave-js-server', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),
  clearZWaveJsServer: () => request<ZWaveJsServerStatus>('/api/v1/integrations/zwave-js-server', { method: 'DELETE' }),
  /** Reads the SmartStart list from the address sent, or the saved one, and saves nothing. */
  readZWaveJsServerEntries: (from: { url?: string }) =>
    request<ZWaveJsServerEntriesResponse>('/api/v1/integrations/zwave-js-server/entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(from),
    }),
  /** How many SmartStart entries are new, from the server's saved copy of the list. */
  getZWaveJsServerSummary: (signal?: AbortSignal) =>
    request<ZWaveJsServerSummaryResponse>('/api/v1/integrations/zwave-js-server/summary', { signal }),
  listHomeAssistantDevices: (signal?: AbortSignal, opts?: { refresh?: boolean }) =>
    request<HomeAssistantDevicesResponse>(
      `/api/v1/integrations/home-assistant/devices${opts?.refresh ? '?refresh=1' : ''}`,
      { signal }
    ),
  /** Sets Home Assistant devices aside on the matching screen, or takes them back. */
  ignoreHomeAssistantDevices: (change: HomeAssistantIgnoredRequest) =>
    request<HomeAssistantStatus>('/api/v1/integrations/home-assistant/ignored', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(change),
    }),
  linkHomeAssistantDevices: (links: HomeAssistantLinksRequest['links']) =>
    request<HomeAssistantLinksResult>('/api/v1/integrations/home-assistant/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ links }),
    }),
};
