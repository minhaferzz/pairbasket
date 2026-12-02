import type { Category, Device, MetaResponse, PairingCode, Area } from '@pairbasket/shared';
import type { TrashedDevice } from '../src/lib/api.js';

let seq = 0;

/** A saved Matter code with a typed (manual) code only. */
export function matterCode(manualCode: string, id = `code-${manualCode}`): PairingCode {
  return { id, protocol: 'matter', qrPayload: null, manualCode, decoded: null, createdAt: '2026-11-01T00:00:00.000Z' };
}

/** A saved HomeKit setup code. */
export function homekitCode(
  manualCode: string,
  qrPayload: string | null = null,
  id = `code-${manualCode}`
): PairingCode {
  return { id, protocol: 'homekit', qrPayload, manualCode, decoded: null, createdAt: '2026-11-01T00:00:00.000Z' };
}

export function makeDevice(overrides: Partial<Device> = {}): Device {
  seq += 1;
  return {
    id: `dev-${seq}`,
    name: `Device ${seq}`,
    codes: [matterCode(`3497-011-${String(1000 + seq)}`, `code-${seq}`)],
    vendorId: null,
    productId: null,
    categoryId: 'cat-light',
    areaId: 'area-kitchen',
    locationDetail: null,
    manufacturer: null,
    model: null,
    serialNumber: null,
    status: 'active',
    isFavorite: false,
    notes: null,
    stickerImagePath: null,
    deviceImagePath: null,
    purchaseDate: null,
    tags: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  } as Device;
}

export function makeTrashed(overrides: Partial<TrashedDevice> = {}): TrashedDevice {
  return {
    ...makeDevice(),
    deletedAt: '2026-11-20T00:00:00.000Z',
    purgeAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  } as TrashedDevice;
}

export const AREAS: Area[] = [
  { id: 'area-kitchen', name: 'Kitchen', sortOrder: 0 },
  { id: 'area-office', name: 'Office', sortOrder: 1 },
];

export const CATEGORIES: Category[] = [{ id: 'cat-light', name: 'Lights' }];

export function makeMeta(overrides: Partial<MetaResponse> = {}): MetaResponse {
  return {
    lastModified: '2026-11-01T00:00:00.000Z',
    deviceCount: 0,
    unsortedCount: 0,
    appVersion: '1.0.0',
    vaultId: 'vault-test',
    authMode: 'none',
    autoJsonMirror: true,
    dclLookupEnabled: false,
    authRequired: false,
    httpsEnabled: false,
    publicHttpsPort: null,
    trashCount: 0,
    trashRetentionDays: 30,
    syncSeq: 0,
    ...overrides,
  };
}
