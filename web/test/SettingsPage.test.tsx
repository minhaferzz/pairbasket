import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { BackupLogItem, ImportSummary } from '../src/lib/api.js';
import { CATEGORIES, AREAS, makeDevice, makeTrashed, matterCode } from './fixtures.js';

vi.mock('../src/lib/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api.js')>();
  return {
    ...actual,
    api: {
      getSettings: vi.fn(),
      listBackups: vi.fn(),
      listTrash: vi.fn(),
      restoreDevices: vi.fn(),
      purgeTrashedDevice: vi.fn(),
      emptyTrash: vi.fn(),
      deleteArea: vi.fn(),
      importBundle: vi.fn(),
      runBackupNow: vi.fn(),
      updateSettings: vi.fn(),
    },
  };
});
vi.mock('../src/components/QrDisplay.js', () => ({ QrDisplay: () => null }));

import { SettingsPage } from '../src/components/SettingsPage.js';
import type { ThemePreference } from '../src/hooks/useTheme.js';
import type { SettingsSection } from '../src/lib/settingsRoute.js';
import { api } from '../src/lib/api.js';

const lamp = makeTrashed({ id: 'lamp', name: 'Desk Lamp', codes: [matterCode('3497-011-2332')] });
const plug = makeTrashed({ id: 'plug', name: 'Kettle Plug' });

let confirmSpy: MockInstance<(message?: string) => boolean>;

beforeEach(() => {
  vi.mocked(api.getSettings).mockResolvedValue({
    authMode: 'none',
    autoJsonMirror: true,
    mirrorLastSyncedAt: null,
    mirrorExists: false,
    dclLookupEnabled: false,
    autoBackupCron: '0 3 * * *',
    autoBackupRetention: 7,
    hasApiKey: false,
  });
  vi.mocked(api.listBackups).mockResolvedValue([]);
  vi.mocked(api.listTrash).mockResolvedValue([lamp, plug]);
  confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
});

function renderSettings(devices = [makeDevice()]) {
  const onChanged = vi.fn();
  const onClose = vi.fn();
  const onThemeChange = vi.fn();
  // The app keeps the section in the address; here it's plain state.
  function Page() {
    const [section, setSection] = useState<SettingsSection | null>(null);
    const [theme, setTheme] = useState<ThemePreference>('system');
    return (
      <SettingsPage
        areas={AREAS}
        categories={CATEGORIES}
        tags={[]}
        devices={devices}
        trashRetentionDays={14}
        theme={theme}
        onThemeChange={(t) => {
          onThemeChange(t);
          setTheme(t);
        }}
        section={section}
        onNavigate={setSection}
        onClose={onClose}
        onChanged={onChanged}
      />
    );
  }
  render(<Page />);
  return { onChanged, onClose, onThemeChange, user: userEvent.setup() };
}

const nav = () => within(screen.getByRole('navigation', { name: 'Settings sections' }));

async function openTrash(user: ReturnType<typeof userEvent.setup>) {
  await user.click(nav().getByRole('button', { name: 'Trash' }));
  await screen.findByText('Desk Lamp');
}

describe('Settings · Trash', () => {
  it('lists trashed devices with the retention period', async () => {
    const { user } = renderSettings();
    await openTrash(user);
    expect(screen.getByText('Kettle Plug')).toBeTruthy();
    expect(screen.getByText(/stay here for 14 days/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Restore/ })).toHaveLength(2);
  });

  it('shows an empty state when Trash is empty', async () => {
    vi.mocked(api.listTrash).mockResolvedValue([]);
    const { user } = renderSettings();
    await user.click(nav().getByRole('button', { name: 'Trash' }));
    expect(await screen.findByText('Trash is empty.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Empty Trash/ })).toBeNull();
  });

  it('restore brings a device back, refreshes the list, and tells the app', async () => {
    vi.mocked(api.restoreDevices).mockResolvedValue({ restored: ['lamp'], conflicts: [] });
    const { user, onChanged } = renderSettings();
    await openTrash(user);
    vi.mocked(api.listTrash).mockResolvedValue([plug]);

    await user.click(screen.getAllByRole('button', { name: /Restore/ })[0]!);

    expect(api.restoreDevices).toHaveBeenCalledWith(['lamp']);
    expect(await screen.findByText('Restored Desk Lamp.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Desk Lamp')).toBeNull());
    expect(onChanged).toHaveBeenCalled();
  });

  it('restore explains a pairing-code conflict and leaves the device in Trash', async () => {
    vi.mocked(api.restoreDevices).mockResolvedValue({
      restored: [],
      conflicts: [{ id: 'lamp', existingDeviceId: 'other' }],
    });
    const { user, onChanged } = renderSettings();
    await openTrash(user);
    await user.click(screen.getAllByRole('button', { name: /Restore/ })[0]!);

    expect(await screen.findByText(/Desk Lamp can't be restored: another device .* same pairing code/)).toBeTruthy();
    expect(screen.getByText('Desk Lamp')).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('permanent delete asks first and warns it cannot be undone', async () => {
    vi.mocked(api.purgeTrashedDevice).mockResolvedValue({ ok: true });
    const { user } = renderSettings();
    await openTrash(user);

    confirmSpy.mockReturnValueOnce(false);
    await user.click(screen.getByRole('button', { name: 'Delete Desk Lamp permanently' }));
    expect(api.purgeTrashedDevice).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete Desk Lamp permanently' }));
    expect(String(confirmSpy.mock.calls[1]![0])).toContain('cannot be undone');
    expect(api.purgeTrashedDevice).toHaveBeenCalledWith('lamp');
  });

  it('Empty Trash confirms with the count and reports how many were deleted', async () => {
    vi.mocked(api.emptyTrash).mockResolvedValue({ purged: 2 });
    const { user } = renderSettings();
    await openTrash(user);
    vi.mocked(api.listTrash).mockResolvedValue([]);

    await user.click(screen.getByRole('button', { name: /Empty Trash/ }));

    expect(String(confirmSpy.mock.calls[0]![0])).toContain('Permanently delete all 2 devices in Trash?');
    expect(await screen.findByText('Permanently deleted 2 devices.')).toBeTruthy();
    expect(await screen.findByText('Trash is empty.')).toBeTruthy();
  });

  it('a failed action shows the server error on the page', async () => {
    vi.mocked(api.emptyTrash).mockRejectedValue(new Error('Disk full'));
    const { user } = renderSettings();
    await openTrash(user);
    await user.click(screen.getByRole('button', { name: /Empty Trash/ }));
    expect(await screen.findByText('Disk full')).toBeTruthy();
  });
});

describe('Settings · deleting an area (MV-22)', () => {
  it('says how many devices will become unassigned, and deletes only after a yes', async () => {
    vi.mocked(api.deleteArea).mockResolvedValue({ ok: true });
    const devices = [
      makeDevice({ areaId: 'area-kitchen' }),
      makeDevice({ areaId: 'area-kitchen' }),
      makeDevice({ areaId: 'area-office' }),
    ];
    const { user, onChanged } = renderSettings(devices);
    await user.click(nav().getByRole('button', { name: /^Areas/ }));

    confirmSpy.mockReturnValueOnce(false);
    await user.click(screen.getAllByTitle('Delete area')[0]!); // Kitchen
    expect(String(confirmSpy.mock.calls[0]![0])).toContain('2 devices in it will become unassigned');
    expect(api.deleteArea).not.toHaveBeenCalled();

    await user.click(screen.getAllByTitle('Delete area')[0]!);
    expect(api.deleteArea).toHaveBeenCalledWith('area-kitchen');
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});

describe('Settings · Backups', () => {
  const backup = (over: Partial<BackupLogItem>): BackupLogItem => ({
    id: 'b',
    kind: 'scheduled',
    status: 'success',
    filePath: 'mattervault-x.db',
    sizeBytes: 48 * 1024,
    createdAt: new Date().toISOString(),
    errorMessage: null,
    available: true,
    ...over,
  });

  async function openBackups() {
    const out = renderSettings();
    await out.user.click(nav().getByRole('button', { name: 'Backups' }));
    return out;
  }

  it('says when automatic backups run and how many are kept', async () => {
    await openBackups();
    expect(await screen.findByText(/Every day at .*, the server saves a backup of your vault and keeps the newest 7\./)).toBeTruthy();
  });

  it('lists the backups that can still be downloaded, and failures with their reason', async () => {
    vi.mocked(api.listBackups).mockResolvedValue([
      backup({ id: 'new', kind: 'manual' }),
      backup({ id: 'bad', status: 'failed', filePath: null, sizeBytes: null, errorMessage: 'disk full', available: false }),
      backup({ id: 'old', available: false }),
    ]);
    const { user } = await openBackups();
    expect(await screen.findByText('Made by hand · 48 KB')).toBeTruthy();
    expect(screen.getByText('Failed: disk full')).toBeTruthy();
    // The removed one isn't listed: only one Download, for the backup that still exists.
    const downloads = screen.getAllByRole('button', { name: 'Download' });
    expect(downloads).toHaveLength(1);

    await user.click(downloads[0]!);
    expect(screen.getAllByRole('menuitem').map((i) => i.getAttribute('href'))).toEqual([
      '/api/v1/backups/new/download?format=json',
      '/api/v1/backups/new/download?format=db',
    ]);
  });

  it('offers three downloads, honest about what restores', async () => {
    await openBackups();
    const json = screen.getByRole('link', { name: /Vault backup \(\.json\)/ });
    const zip = screen.getByRole('link', { name: /Backup with photos \(\.zip\)/ });
    const csv = screen.getByRole('link', { name: /Spreadsheet \(\.csv\)/ });
    expect([json, zip, csv].map((a) => a.getAttribute('href'))).toEqual([
      '/api/v1/export?format=json',
      '/api/v1/export?format=zip',
      '/api/v1/export?format=csv',
    ]);
    expect(zip.textContent).toContain('photos aren’t restored');
    expect(csv.textContent).toContain('can’t be restored');
  });

  it('previews a restore in words, rechecks when the choice changes, then restores', async () => {
    const summary = (over: Partial<ImportSummary>): ImportSummary => ({
      dryRun: true,
      strategy: 'skip',
      totalInFile: 3,
      added: 2,
      updated: 0,
      skipped: 1,
      restored: 0,
      invalid: 0,
      areasCreated: 0,
      categoriesCreated: 0,
      ...over,
    });
    vi.mocked(api.importBundle)
      .mockResolvedValueOnce(summary({}))
      .mockResolvedValueOnce(summary({ strategy: 'overwrite', skipped: 0, updated: 1 }))
      .mockResolvedValueOnce(summary({ dryRun: false, strategy: 'overwrite', skipped: 0, updated: 1 }));
    const { user, onChanged } = await openBackups();

    const file = new File([JSON.stringify({ schemaVersion: 2, devices: [] })], 'vault.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Choose a backup file'), file);
    expect(await screen.findByText('2 new devices will be added.')).toBeTruthy();
    expect(screen.getByText('1 device already in your vault will be left as it is.')).toBeTruthy();
    expect(vi.mocked(api.importBundle).mock.calls[0]![1]).toEqual({ dryRun: true, strategy: 'skip' });

    await user.click(screen.getByRole('radio', { name: 'Replace with the backup’s version' }));
    expect(await screen.findByText('1 device already in your vault will be replaced with the file’s version.')).toBeTruthy();
    expect(vi.mocked(api.importBundle).mock.calls[1]![1]).toEqual({ dryRun: true, strategy: 'overwrite' });

    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(vi.mocked(api.importBundle).mock.calls[2]![1]).toEqual({ dryRun: false, strategy: 'overwrite' });
    expect(await screen.findByText('Restored from vault.json: 2 added, 1 updated.')).toBeTruthy();
    expect(onChanged).toHaveBeenCalled();
  });

  it('turns the vault.json copy for other backup tools on and off', async () => {
    vi.mocked(api.updateSettings).mockImplementation(async (patch) => ({
      ...(await api.getSettings()),
      ...patch,
    }) as never);
    const { user } = await openBackups();
    const toggle = await screen.findByRole('switch', { name: 'Keep vault.json up to date' });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    await user.click(toggle);
    expect(api.updateSettings).toHaveBeenCalledWith({ autoJsonMirror: false });
  });
});

describe('Settings · the page', () => {
  it('lists every section; choosing one shows it, and All settings goes back to the list', async () => {
    const { user } = renderSettings();
    expect(nav().getAllByRole('button').map((b) => b.textContent?.replace(/\d+$/, ''))).toEqual([
      'General',
      'Areas',
      'Categories',
      'Tags',
      'Backups',
      'Trash',
      'Mobile app & API',
    ]);
    // Nothing chosen yet: wider screens show General, but no section is marked as the current page.
    expect(screen.getByRole('heading', { name: 'General' })).toBeTruthy();
    expect(nav().queryByRole('button', { current: 'page' })).toBeNull();

    await user.click(nav().getByRole('button', { name: 'Mobile app & API' }));
    expect(screen.getByRole('heading', { name: 'Mobile app & API' })).toBeTruthy();
    expect(nav().getByRole('button', { current: 'page' }).textContent).toBe('Mobile app & API');
    expect(screen.getByRole('button', { name: /Generate key/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'All settings' }));
    expect(nav().queryByRole('button', { current: 'page' })).toBeNull();
  });

  it('a banner stays with the section it came from', async () => {
    vi.mocked(api.emptyTrash).mockRejectedValue(new Error('Disk full'));
    const { user } = renderSettings();
    await openTrash(user);
    await user.click(screen.getByRole('button', { name: /Empty Trash/ }));
    expect(await screen.findByText('Disk full')).toBeTruthy();
    await user.click(nav().getByRole('button', { name: 'Backups' }));
    expect(screen.queryByText('Disk full')).toBeNull();
  });

  it('Vault goes back to the devices', async () => {
    const { user, onClose } = renderSettings();
    await user.click(screen.getByRole('button', { name: 'Vault' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Settings · General', () => {
  it('chooses System, Light or Dark in one step', async () => {
    const { user, onThemeChange } = renderSettings();
    await user.click(nav().getByRole('button', { name: 'General' }));
    const themes = within(screen.getByRole('radiogroup', { name: 'Theme' }));
    expect(themes.getByRole('radio', { name: 'System' }).getAttribute('aria-checked')).toBe('true');

    await user.click(themes.getByRole('radio', { name: 'Dark' }));
    expect(onThemeChange).toHaveBeenCalledWith('dark');
    expect(themes.getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('true');
    expect(themes.getByRole('radio', { name: 'System' }).getAttribute('aria-checked')).toBe('false');
  });
});

describe('Settings · General · device details', () => {
  it('turns the CSA maker and model lookup on', async () => {
    vi.mocked(api.updateSettings).mockResolvedValue({} as never);
    const { user } = renderSettings();
    await user.click(nav().getByRole('button', { name: 'General' }));
    const toggle = await screen.findByRole('switch', { name: 'Look up makers and models' });
    expect((toggle as HTMLInputElement).checked).toBe(false);
    await user.click(toggle);
    expect(api.updateSettings).toHaveBeenCalledWith({ dclLookupEnabled: true });
  });
});
