import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupLogItem, ImportSummary } from '@pairbasket/shared';
import { CATEGORIES, AREAS, makeDevice, makeMeta, makeTrashed, matterCode } from './fixtures.js';

vi.mock('../src/lib/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api.js')>();
  return {
    ...actual,
    api: {
      ...(await import('./apiMock.js')).reads(),
      getSettings: vi.fn(),
      listBackups: vi.fn(),
      listTrash: vi.fn(),
      listPhoneKeys: vi.fn(),
      createPairing: vi.fn(),
      endPairing: vi.fn(),
      revokePhoneKey: vi.fn(),
      restoreDevices: vi.fn(),
      purgeTrashedDevice: vi.fn(),
      emptyTrash: vi.fn(),
      deleteArea: vi.fn(),
      renameTag: vi.fn(),
      importBundle: vi.fn(),
      runBackupNow: vi.fn(),
      updateSettings: vi.fn(),
    },
  };
});
vi.mock('../src/components/QrDisplay.js', () => ({ QrDisplay: () => null }));

import { SettingsPage } from '../src/components/settings/SettingsPage.js';
import type { ThemePreference } from '../src/hooks/useTheme.js';
import type { SettingsSection } from '../src/lib/settingsRoute.js';
import { api } from '../src/lib/api.js';
import { ConfirmProvider } from '../src/components/Confirm.js';
import { refreshed, render } from './queries.js';

const lamp = makeTrashed({ id: 'lamp', name: 'Desk Lamp', codes: [matterCode('3497-011-2332')] });
const plug = makeTrashed({ id: 'plug', name: 'Kettle Plug' });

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
  vi.mocked(api.listPhoneKeys).mockResolvedValue([]);
  vi.mocked(api.endPairing).mockResolvedValue({ ok: true });
  vi.mocked(api.listTrash).mockResolvedValue([lamp, plug]);
});

function renderSettings(devices = [makeDevice()]) {
  const onClose = vi.fn();
  const onThemeChange = vi.fn();
  // The app keeps the section in the address; here it's plain state.
  function Page() {
    const [section, setSection] = useState<SettingsSection | null>(null);
    const [theme, setTheme] = useState<ThemePreference>('system');
    return (
      <SettingsPage
        theme={theme}
        onThemeChange={(t) => {
          onThemeChange(t);
          setTheme(t);
        }}
        section={section}
        onNavigate={setSection}
        onClose={onClose}
      />
    );
  }
  const { unmount, client } = render(
    <ConfirmProvider>
      <Page />
    </ConfirmProvider>,
    { lists: { areas: AREAS, categories: CATEGORIES, tags: [], devices, meta: makeMeta({ trashRetentionDays: 14 }) } }
  );
  return { onClose, onThemeChange, unmount, client, user: userEvent.setup() };
}

const nav = () => within(screen.getByRole('navigation', { name: 'Settings sections' }));

/** Answers the confirmation that's open with one of its buttons; returns what it said. */
async function answer(user: ReturnType<typeof userEvent.setup>, button: string): Promise<string> {
  const dialog = await screen.findByRole('alertdialog');
  const text = dialog.textContent ?? '';
  await user.click(within(dialog).getByRole('button', { name: button }));
  return text;
}

async function openTrash(user: ReturnType<typeof userEvent.setup>) {
  await user.click(nav().getByRole('button', { name: /^Trash/ }));
  await screen.findByText('Desk Lamp');
}

describe('Settings · loading', () => {
  it('says so when the server’s settings can’t be loaded, and Trash when it can’t be read', async () => {
    vi.mocked(api.getSettings).mockRejectedValue(new Error('Server error'));
    vi.mocked(api.listTrash).mockRejectedValue(new Error('Trash is unreadable'));
    const { user } = renderSettings();
    expect(await screen.findByText(/Couldn’t load the server’s settings: Server error/)).toBeTruthy();
    await user.click(nav().getByRole('button', { name: /Trash/ }));
    expect(await screen.findByText('Trash is unreadable')).toBeTruthy();
  });
});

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
    await user.click(nav().getByRole('button', { name: /^Trash/ }));
    expect(await screen.findByText('Trash is empty.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Empty Trash/ })).toBeNull();
  });

  it('restore brings a device back, refreshes the list, and tells the app', async () => {
    vi.mocked(api.restoreDevices).mockResolvedValue({ restored: ['lamp'], conflicts: [] });
    const { user } = renderSettings();
    await openTrash(user);
    vi.mocked(api.listTrash).mockResolvedValue([plug]);

    await user.click(screen.getAllByRole('button', { name: /Restore/ })[0]!);

    expect(api.restoreDevices).toHaveBeenCalledWith(['lamp']);
    expect(await screen.findByText('Restored Desk Lamp.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Desk Lamp')).toBeNull());
    // Restoring changes Trash, the devices and the counts (tags came back with it too).
    expect(refreshed()).toEqual(['devices', 'meta', 'tags', 'trash']);
  });

  it('restore explains a pairing-code conflict and leaves the device in Trash', async () => {
    vi.mocked(api.restoreDevices).mockResolvedValue({
      restored: [],
      conflicts: [{ id: 'lamp', existingDeviceId: 'other' }],
    });
    const { user } = renderSettings();
    await openTrash(user);
    await user.click(screen.getAllByRole('button', { name: /Restore/ })[0]!);

    expect(await screen.findByText(/Desk Lamp can't be restored: another device .* same pairing code/)).toBeTruthy();
    expect(screen.getByText('Desk Lamp')).toBeTruthy();
    // Every restore reads Trash again once it's done, even one that brought nothing back.
    expect(refreshed()).toEqual(['devices', 'meta', 'tags', 'trash']);
  });

  it('permanent delete asks first and warns it cannot be undone', async () => {
    vi.mocked(api.purgeTrashedDevice).mockResolvedValue({ ok: true });
    const { user } = renderSettings();
    await openTrash(user);

    await user.click(screen.getByRole('button', { name: 'Delete Desk Lamp permanently' }));
    await answer(user, 'Cancel');
    expect(api.purgeTrashedDevice).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete Desk Lamp permanently' }));
    expect(await answer(user, 'Delete for good')).toContain('cannot be undone');
    expect(api.purgeTrashedDevice).toHaveBeenCalledWith('lamp');
  });

  it('Empty Trash confirms with the count and reports how many were deleted', async () => {
    vi.mocked(api.emptyTrash).mockResolvedValue({ purged: 2 });
    const { user } = renderSettings();
    await openTrash(user);
    vi.mocked(api.listTrash).mockResolvedValue([]);

    await user.click(screen.getByRole('button', { name: /Empty Trash/ }));

    expect(await answer(user, 'Empty Trash')).toContain('Permanently delete all 2 devices in Trash?');
    expect(await screen.findByText('Permanently deleted 2 devices.')).toBeTruthy();
    expect(await screen.findByText('Trash is empty.')).toBeTruthy();
  });

  it('a failed action shows the server error on the page', async () => {
    vi.mocked(api.emptyTrash).mockRejectedValue(new Error('Disk full'));
    const { user } = renderSettings();
    await openTrash(user);
    await user.click(screen.getByRole('button', { name: /Empty Trash/ }));
    await answer(user, 'Empty Trash');
    expect(await screen.findByText('Disk full')).toBeTruthy();
  });
});

describe('Settings · deleting an area', () => {
  it('says how many devices will become unassigned, and deletes only after a yes', async () => {
    vi.mocked(api.deleteArea).mockResolvedValue({ ok: true });
    const devices = [
      makeDevice({ areaId: 'area-kitchen' }),
      makeDevice({ areaId: 'area-kitchen' }),
      makeDevice({ areaId: 'area-office' }),
    ];
    const { user } = renderSettings(devices);
    await user.click(nav().getByRole('button', { name: /^Areas/ }));

    await user.click(screen.getAllByTitle('Delete area')[0]!); // Kitchen
    expect(await answer(user, 'Cancel')).toContain('2 devices in it will become unassigned');
    expect(api.deleteArea).not.toHaveBeenCalled();

    await user.click(screen.getAllByTitle('Delete area')[0]!);
    await answer(user, 'Delete');
    expect(api.deleteArea).toHaveBeenCalledWith('area-kitchen');
    await waitFor(() => expect(refreshed()).toEqual(['areas', 'devices', 'meta']));
  });
});

describe('Settings · Backups', () => {
  const backup = (over: Partial<BackupLogItem>): BackupLogItem => ({
    id: 'b',
    kind: 'scheduled',
    status: 'success',
    filePath: 'pairbasket-x.db',
    sizeBytes: 48 * 1024,
    createdAt: new Date().toISOString(),
    errorMessage: null,
    available: true,
    ...over,
  });

  async function openBackups() {
    const out = renderSettings();
    await out.user.click(nav().getByRole('button', { name: /^Backups/ }));
    return out;
  }

  it('says when automatic backups run and how many are kept', async () => {
    await openBackups();
    expect(await screen.findByText(/Every day at .*, the server saves a backup and keeps the newest 7\./)).toBeTruthy();
  });

  it('lists the backups that can still be downloaded, and failures with their reason', async () => {
    vi.mocked(api.listBackups).mockResolvedValue([
      backup({ id: 'new', kind: 'manual' }),
      backup({
        id: 'bad',
        status: 'failed',
        filePath: null,
        sizeBytes: null,
        errorMessage: 'disk full',
        available: false,
      }),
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

  it('offers three downloads, each saying what’s in it', async () => {
    await openBackups();
    const json = screen.getByRole('link', { name: /^Backup\s*\.json/ });
    const zip = screen.getByRole('link', { name: /^With photos\s*\.zip/ });
    const csv = screen.getByRole('link', { name: /^Spreadsheet\s*\.csv/ });
    expect([json, zip, csv].map((a) => a.getAttribute('href'))).toEqual([
      '/api/v1/export?format=json',
      '/api/v1/export?format=zip',
      '/api/v1/export?format=csv',
    ]);
    expect(zip.textContent).toContain('plus sticker and device photos');
    expect(csv.textContent).toContain('One row per code');
    // Whether a file can be brought back is said where it's brought back.
    expect(screen.getByText(/A Spreadsheet \.csv can’t be used here/)).toBeTruthy();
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
    const { user } = await openBackups();

    const file = new File([JSON.stringify({ schemaVersion: 2, devices: [] })], 'vault.json', {
      type: 'application/json',
    });
    await user.upload(screen.getByLabelText('Choose a backup file'), file);
    expect(await screen.findByText('2 new devices will be added.')).toBeTruthy();
    expect(screen.getByText('1 device you already have will be left as it is.')).toBeTruthy();
    expect(vi.mocked(api.importBundle).mock.calls[0]![1]).toEqual({ dryRun: true, strategy: 'skip' });

    await user.click(screen.getByRole('radio', { name: 'Replace with the backup’s version' }));
    expect(await screen.findByText('1 device you already have will be replaced with the file’s version.')).toBeTruthy();
    expect(vi.mocked(api.importBundle).mock.calls[1]![1]).toEqual({ dryRun: true, strategy: 'overwrite' });

    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(vi.mocked(api.importBundle).mock.calls[2]![1]).toEqual({ dryRun: false, strategy: 'overwrite' });
    expect(await screen.findByText('Restored from vault.json: 2 added, 1 updated.')).toBeTruthy();
    // A restore can change anything in the vault.
    expect(refreshed()).toEqual(['areas', 'backups', 'categories', 'devices', 'meta', 'tags', 'trash']);
  });

  it('a preview that answers late never replaces the one for the choice on show', async () => {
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
    let answerOverwrite: (s: ImportSummary) => void = () => {};
    vi.mocked(api.importBundle).mockImplementation((_bundle, { dryRun, strategy }) =>
      !dryRun
        ? Promise.resolve(summary({ dryRun: false }))
        : strategy === 'skip'
          ? Promise.resolve(summary({}))
          : new Promise((resolve) => (answerOverwrite = resolve))
    );
    const { user } = await openBackups();
    const file = new File([JSON.stringify({ schemaVersion: 2, devices: [] })], 'vault.json', {
      type: 'application/json',
    });
    await user.upload(screen.getByLabelText('Choose a backup file'), file);
    const keep = '1 device you already have will be left as it is.';
    expect(await screen.findByText(keep)).toBeTruthy();

    // Overwrite is still being checked: Restore waits for it.
    await user.click(screen.getByRole('radio', { name: 'Replace with the backup’s version' }));
    expect(screen.getByRole('button', { name: 'Restore' })).toHaveProperty('disabled', true);

    // Back to Keep, whose answer is already known; then Overwrite's answer arrives late.
    await user.click(screen.getByRole('radio', { name: 'Keep what you have' }));
    expect(screen.getByRole('button', { name: 'Restore' })).toHaveProperty('disabled', false);
    await act(async () => answerOverwrite(summary({ strategy: 'overwrite', skipped: 0, updated: 1 })));
    expect(screen.getByText(keep)).toBeTruthy();
    expect(screen.queryByText(/will be replaced with the file’s version/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(vi.mocked(api.importBundle).mock.calls.at(-1)![1]).toEqual({ dryRun: false, strategy: 'skip' });
  });

  it('has no vault.json switch: that copy is set on the container', async () => {
    await openBackups();
    await screen.findByText(/keeps the newest 7/);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText(/vault\.json up to date/)).toBeNull();
  });
});

describe('Settings · the page', () => {
  it('lists every section; choosing one shows it, and All settings goes back to the list', async () => {
    const { user } = renderSettings();
    expect(
      nav()
        .getAllByRole('button')
        .map((b) => b.textContent?.replace(/\d+$/, ''))
    ).toEqual(['General', 'Areas', 'Categories', 'Tags', 'Backups', 'Trash', 'Phones and tablets', 'API key']);
    // Trash's count: the two trashed devices. Backups: none yet.
    await waitFor(() => expect(nav().getByRole('button', { name: /Trash/ }).textContent).toBe('Trash2'));
    expect(nav().getByRole('button', { name: /Backups/ }).textContent).toBe('Backups0');
    expect(nav().getByRole('button', { name: /Phones/ }).textContent).toBe('Phones and tablets0');
    // Nothing chosen yet: wider screens show General, but no section is marked as the current page.
    expect(screen.getByRole('heading', { name: 'General' })).toBeTruthy();
    expect(nav().queryByRole('button', { current: 'page' })).toBeNull();

    await user.click(nav().getByRole('button', { name: /^Phones/ }));
    expect(screen.getByRole('heading', { name: 'Phones and tablets' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Connect a phone/ })).toBeTruthy();
    expect(screen.getByText('No phones or tablets connected yet.')).toBeTruthy();
    // The API key is a section of its own; phones don't use it.
    expect(screen.queryByRole('button', { name: /Generate key/ })).toBeNull();

    await user.click(nav().getByRole('button', { name: 'API key' }));
    expect(nav().getByRole('button', { current: 'page' }).textContent).toBe('API key');
    expect(screen.getByRole('button', { name: /Generate key/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'All settings' }));
    expect(nav().queryByRole('button', { current: 'page' })).toBeNull();
  });

  it('a banner stays with the section it came from', async () => {
    vi.mocked(api.emptyTrash).mockRejectedValue(new Error('Disk full'));
    const { user } = renderSettings();
    await openTrash(user);
    await user.click(screen.getByRole('button', { name: /Empty Trash/ }));
    await answer(user, 'Empty Trash');
    expect(await screen.findByText('Disk full')).toBeTruthy();
    await user.click(nav().getByRole('button', { name: /^Backups/ }));
    expect(screen.queryByText('Disk full')).toBeNull();
  });

  it('Devices goes back to the devices', async () => {
    const { user, onClose } = renderSettings();
    await user.click(screen.getByRole('button', { name: 'Devices' }));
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
    const toggle = await screen.findByRole('switch', { name: 'Look up maker and model' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await user.click(toggle);
    expect(api.updateSettings).toHaveBeenCalledWith({ dclLookupEnabled: true });
  });
});

describe('Settings · Tags', () => {
  const TAGS = [
    { id: 't1', name: 'Thred' },
    { id: 't2', name: 'Thread' },
    { id: 't3', name: 'Old' },
  ];
  function renderTags() {
    const devices = [
      makeDevice({ tags: [TAGS[0]!] }),
      makeDevice({ tags: [TAGS[0]!, TAGS[1]!] }),
      makeDevice({ tags: [TAGS[1]!] }),
    ];
    function Page() {
      const [section, setSection] = useState<SettingsSection | null>('tags');
      return (
        <SettingsPage
          theme="system"
          onThemeChange={vi.fn()}
          section={section}
          onNavigate={setSection}
          onClose={vi.fn()}
        />
      );
    }
    render(
      <ConfirmProvider>
        <Page />
      </ConfirmProvider>,
      { lists: { areas: AREAS, categories: CATEGORIES, tags: TAGS, devices } }
    );
    return { user: userEvent.setup() };
  }

  it('shows how many devices have each tag, and marks unused ones', () => {
    renderTags();
    const row = (name: string) => screen.getByRole('button', { name: `Rename tag ${name}` }).closest('li')!;
    expect(row('Thred').textContent).toContain('2 devices');
    expect(row('Thread').textContent).toContain('2 devices');
    expect(row('Old').textContent).toContain('Unused');
  });

  it('renames a tag', async () => {
    vi.mocked(api.renameTag).mockResolvedValue({ id: 't3', name: 'Legacy', merged: false });
    const { user } = renderTags();
    await user.click(screen.getByRole('button', { name: 'Rename tag Old' }));
    const field = screen.getByRole('textbox', { name: 'New name for Old' });
    await user.clear(field);
    await user.type(field, 'Legacy{Enter}');
    expect(api.renameTag).toHaveBeenCalledWith('t3', 'Legacy');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(await screen.findByText('Renamed “Old” to “Legacy”.')).toBeTruthy();
    expect(refreshed()).toEqual(['devices', 'meta', 'tags']);
  });

  it('asks before renaming onto another tag, which merges them', async () => {
    vi.mocked(api.renameTag).mockResolvedValue({ id: 't2', name: 'Thread', merged: true });
    const { user } = renderTags();
    await user.click(screen.getByRole('button', { name: 'Rename tag Thred' }));
    const field = screen.getByRole('textbox', { name: 'New name for Thred' });
    await user.clear(field);

    await user.type(field, 'thread{Enter}');
    const question = await answer(user, 'Cancel');
    expect(question).toContain('Merge “Thred” into “Thread”?');
    expect(question).toContain('2 devices tagged “Thred” will be tagged “Thread” instead');
    expect(api.renameTag).not.toHaveBeenCalled();

    // Focus is back in the field, so Enter asks again.
    await user.keyboard('{Enter}');
    await answer(user, 'Merge');
    expect(api.renameTag).toHaveBeenCalledWith('t1', 'thread');
    expect(await screen.findByText('Merged “Thred” into “Thread”.')).toBeTruthy();
  });
});

describe('Settings · API key', () => {
  it('shows a new key once, and keeps it out of the cache', async () => {
    vi.mocked(api.updateSettings).mockResolvedValue({
      authMode: 'none',
      autoJsonMirror: true,
      mirrorLastSyncedAt: null,
      mirrorExists: false,
      dclLookupEnabled: false,
      autoBackupCron: '0 3 * * *',
      autoBackupRetention: 7,
      hasApiKey: true,
      apiKey: 'pb.new-secret-key',
    });
    const { user, client } = renderSettings();
    await user.click(nav().getByRole('button', { name: /^API key/ }));
    await user.click(await screen.findByRole('button', { name: /Generate key/ }));

    expect(api.updateSettings).toHaveBeenCalledWith({ rotateApiKey: true });
    expect(await screen.findByText('pb.new-secret-key')).toBeTruthy();
    const cached = client.getQueryData<Record<string, unknown>>(['settings']);
    expect(cached?.hasApiKey).toBe(true);
    expect(cached).not.toHaveProperty('apiKey');
  });
});

describe('Settings · Phones and tablets', () => {
  const CODE = 'pbp.0190-pair.secret-part';

  async function showQr() {
    vi.mocked(api.createPairing).mockResolvedValue({
      code: CODE,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    const out = renderSettings();
    await out.user.click(nav().getByRole('button', { name: /^Phones/ }));
    await out.user.click(screen.getByRole('button', { name: /Connect a phone/ }));
    expect(await screen.findByText('Waiting for the app…')).toBeTruthy();
    return out;
  }

  it('copies the address and the code for typing into the app', async () => {
    const { user } = await showQr();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: 'Copy address' }));
    expect(writeText).toHaveBeenLastCalledWith(window.location.origin);
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenLastCalledWith(CODE);
    expect(screen.getByRole('button', { name: 'Copy code' }).textContent).toBe('Copied');
  });

  const pixel = { id: 'k1', name: 'Pixel 9', createdAt: '2026-12-01T10:00:00Z', lastUsedAt: null };

  it('shows the phone that uses the QR, and closes the QR', async () => {
    await showQr();
    // The phones are read again every 2 s while the QR is up; this time the phone is there.
    vi.mocked(api.listPhoneKeys).mockResolvedValue([pixel]);
    expect(await screen.findByText('Pixel 9 is connected.', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText('Waiting for the app…')).toBeNull();
    expect(screen.getByText('Pixel 9')).toBeTruthy();
    // Its code was spent by the phone, so it isn't ended.
    expect(api.endPairing).not.toHaveBeenCalled();
  });

  it('a phone already connected is not taken for the new one, even if the list loads late', async () => {
    vi.mocked(api.createPairing).mockResolvedValue({
      code: CODE,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    // The phones list is slow to arrive: Connect is clicked before it has.
    vi.mocked(api.listPhoneKeys).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve([pixel]), 300))
    );
    const { user } = renderSettings();
    await user.click(nav().getByRole('button', { name: /^Phones/ }));
    await user.click(screen.getByRole('button', { name: /Connect a phone/ }));
    expect(await screen.findByText('Waiting for the app…', {}, { timeout: 2000 })).toBeTruthy();

    await new Promise((r) => setTimeout(r, 2500));
    expect(screen.queryByText('Pixel 9 is connected.')).toBeNull();
    expect(screen.getByText('Waiting for the app…')).toBeTruthy();
  });

  it('leaving Phones while the code is being made ends that code when it arrives', async () => {
    let answer: (made: { code: string; expiresAt: string }) => void = () => {};
    vi.mocked(api.createPairing).mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { user, unmount } = renderSettings();
    await user.click(nav().getByRole('button', { name: /^Phones/ }));
    await user.click(screen.getByRole('button', { name: /Connect a phone/ }));
    unmount();

    answer({ code: CODE, expiresAt: new Date(Date.now() + 600_000).toISOString() });
    await waitFor(() => expect(api.endPairing).toHaveBeenCalledWith(CODE));
  });

  it('Disconnect asks first, then takes the phone off the list', async () => {
    vi.mocked(api.listPhoneKeys).mockResolvedValue([pixel]);
    vi.mocked(api.revokePhoneKey).mockResolvedValue({ ok: true } as never);
    const { user } = renderSettings();
    await user.click(nav().getByRole('button', { name: /^Phones/ }));
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    expect(await answer(user, 'Disconnect')).toMatch(/stops syncing/);

    expect(api.revokePhoneKey).toHaveBeenCalledWith('k1');
    expect(await screen.findByText('Pixel 9 was disconnected.')).toBeTruthy();
    expect(screen.getByText('No phones or tablets connected yet.')).toBeTruthy();
  });

  it('Cancel closes the QR and ends its code on the server', async () => {
    const { user } = await showQr();
    expect(api.endPairing).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Waiting for the app…')).toBeNull();
    expect(api.endPairing).toHaveBeenCalledWith(CODE);
  });

  it('leaving Phones or Settings ends the code too', async () => {
    const { user, unmount } = await showQr();
    await user.click(nav().getByRole('button', { name: /^Trash/ }));
    expect(api.endPairing).toHaveBeenCalledTimes(1);

    await user.click(nav().getByRole('button', { name: /^Phones/ }));
    await user.click(screen.getByRole('button', { name: /Connect a phone/ }));
    await screen.findByText('Waiting for the app…');
    unmount();
    expect(api.endPairing).toHaveBeenCalledTimes(2);
  });
});
