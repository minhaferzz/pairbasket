import type { SettingsResponse } from '@pairbasket/shared';
import { vi } from 'vitest';
import { makeMeta } from './fixtures.js';

const SETTINGS: SettingsResponse = {
  authMode: 'none',
  autoJsonMirror: false,
  mirrorLastSyncedAt: null,
  mirrorExists: false,
  dclLookupEnabled: false,
  autoBackupCron: '0 3 * * *',
  autoBackupRetention: 7,
  frameAncestors: [],
  hasApiKey: false,
  homeAssistant: { url: null, hasToken: false, ignored: [] },
  zwaveJsServer: { url: null },
};

/**
 * Every read the app's queries make, answering as an empty vault would. A test's mock of the
 * API starts from these, so a component that reads a list the test doesn't care about gets an
 * empty one instead of a missing function; the test sets what it does care about.
 *
 *   vi.mock('../src/lib/api.js', async () => ({ api: { ...(await import('./apiMock.js')).reads(), … } }));
 */
export const reads = () => ({
  getMeta: vi.fn(async () => makeMeta()),
  listDevices: vi.fn(async () => []),
  listAreas: vi.fn(async () => []),
  listCategories: vi.fn(async () => []),
  listTags: vi.fn(async () => []),
  listTrash: vi.fn(async () => []),
  listBackups: vi.fn(async () => []),
  listPhoneKeys: vi.fn(async () => []),
  getSettings: vi.fn(async () => SETTINGS),
  getZWaveJsServerSummary: vi.fn(async () => ({ connected: false, newEntries: null, fetchedAt: null, problem: null })),
});
