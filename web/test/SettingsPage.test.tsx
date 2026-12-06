import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ScriptImportRequestSchema,
  ScriptImportResultSchema,
  type BackupLogItem,
  type ImportSummary,
  type ScriptImportResult,
  type ZWaveJsUiImportResult,
} from '@pairbasket/shared';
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
      importZWaveJsUi: vi.fn(),
      importDevices: vi.fn(),
      runBackupNow: vi.fn(),
      updateSettings: vi.fn(),
      saveHomeAssistant: vi.fn(),
      removeHomeAssistant: vi.fn(),
      testHomeAssistant: vi.fn(),
      listHomeAssistantDevices: vi.fn(),
      linkHomeAssistantDevices: vi.fn(),
      updateDevice: vi.fn(),
      ignoreHomeAssistantDevices: vi.fn(),
      parsePayload: vi.fn(),
    },
  };
});
vi.mock('../src/components/QrDisplay.js', () => ({ QrDisplay: () => null }));

import { SettingsPage } from '../src/components/settings/SettingsPage.js';
import type { ThemePreference } from '../src/hooks/useTheme.js';
import type { SettingsSection } from '../src/lib/settingsRoute.js';
import { api } from '../src/lib/api.js';
import { ConfirmProvider } from '../src/components/Confirm.js';
import { refreshed, render, shownText } from './queries.js';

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
    frameAncestors: [],
    hasApiKey: false,
    homeAssistant: { url: null, hasToken: false, ignored: [] },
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
    const [{ section, page }, setView] = useState<{ section: SettingsSection | null; page?: string }>({
      section: null,
    });
    const [theme, setTheme] = useState<ThemePreference>('system');
    return (
      <SettingsPage
        theme={theme}
        onThemeChange={(t) => {
          onThemeChange(t);
          setTheme(t);
        }}
        section={section}
        page={page ?? null}
        onNavigate={(next, nextPage) => setView({ section: next, page: nextPage })}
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
    ).toEqual(['General', 'Areas', 'Categories', 'Tags', 'Backups', 'Integrations', 'Trash', 'Mobile app', 'API key']);
    // Trash's count: the two trashed devices. Backups: none yet.
    await waitFor(() => expect(nav().getByRole('button', { name: /Trash/ }).textContent).toBe('Trash2'));
    expect(nav().getByRole('button', { name: /Backups/ }).textContent).toBe('Backups0');
    expect(nav().getByRole('button', { name: /Mobile app/ }).textContent).toBe('Mobile app0');
    // Nothing chosen yet: wider screens show General, but no section is marked as the current page.
    expect(screen.getByRole('heading', { name: 'General' })).toBeTruthy();
    expect(nav().queryByRole('button', { current: 'page' })).toBeNull();

    await user.click(nav().getByRole('button', { name: /^Mobile app/ }));
    expect(screen.getByRole('heading', { name: 'Mobile app' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Connect the app/ })).toBeTruthy();
    expect(screen.getByText('Nothing connected yet.')).toBeTruthy();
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

describe('Settings · Integrations · Matter device lookup', () => {
  it('turns the CSA maker and model lookup on, from its page and not General', async () => {
    vi.mocked(api.updateSettings).mockResolvedValue({} as never);
    const { user } = renderSettings();
    await user.click(nav().getByRole('button', { name: 'General' }));
    expect(screen.queryByRole('switch', { name: 'Look up maker and model' })).toBeNull();
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Matter device lookup/ }));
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
          page={null}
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
      frameAncestors: [],
      hasApiKey: true,
      homeAssistant: { url: null, hasToken: false, ignored: [] },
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

describe('Settings · Mobile app', () => {
  const CODE = 'pbp.0190-pair.secret-part';

  async function showQr() {
    vi.mocked(api.createPairing).mockResolvedValue({
      code: CODE,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    const out = renderSettings();
    await out.user.click(nav().getByRole('button', { name: /^Mobile app/ }));
    await out.user.click(screen.getByRole('button', { name: /Connect the app/ }));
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
    await user.click(nav().getByRole('button', { name: /^Mobile app/ }));
    await user.click(screen.getByRole('button', { name: /Connect the app/ }));
    expect(await screen.findByText('Waiting for the app…', {}, { timeout: 2000 })).toBeTruthy();

    await new Promise((r) => setTimeout(r, 2500));
    expect(screen.queryByText('Pixel 9 is connected.')).toBeNull();
    expect(screen.getByText('Waiting for the app…')).toBeTruthy();
  });

  it('leaving Phones while the code is being made ends that code when it arrives', async () => {
    let answer: (made: { code: string; expiresAt: string }) => void = () => {};
    vi.mocked(api.createPairing).mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { user, unmount } = renderSettings();
    await user.click(nav().getByRole('button', { name: /^Mobile app/ }));
    await user.click(screen.getByRole('button', { name: /Connect the app/ }));
    unmount();

    answer({ code: CODE, expiresAt: new Date(Date.now() + 600_000).toISOString() });
    await waitFor(() => expect(api.endPairing).toHaveBeenCalledWith(CODE));
  });

  it('Disconnect asks first, then takes the phone off the list', async () => {
    vi.mocked(api.listPhoneKeys).mockResolvedValue([pixel]);
    vi.mocked(api.revokePhoneKey).mockResolvedValue({ ok: true } as never);
    const { user } = renderSettings();
    await user.click(nav().getByRole('button', { name: /^Mobile app/ }));
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    expect(await answer(user, 'Disconnect')).toMatch(/stops syncing/);

    expect(api.revokePhoneKey).toHaveBeenCalledWith('k1');
    expect(await screen.findByText('Pixel 9 was disconnected.')).toBeTruthy();
    expect(screen.getByText('Nothing connected yet.')).toBeTruthy();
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

    await user.click(nav().getByRole('button', { name: /^Mobile app/ }));
    await user.click(screen.getByRole('button', { name: /Connect the app/ }));
    await screen.findByText('Waiting for the app…');
    unmount();
    expect(api.endPairing).toHaveBeenCalledTimes(2);
  });

  async function openZWaveJsUi(user: ReturnType<typeof userEvent.setup>) {
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Z-Wave JS UI/ }));
  }

  it('lists the integrations; each opens a page of its own, with a way back to the list', async () => {
    vi.mocked(api.getSettings).mockResolvedValue({
      authMode: 'none',
      autoJsonMirror: true,
      mirrorLastSyncedAt: null,
      mirrorExists: false,
      dclLookupEnabled: true,
      autoBackupCron: '0 3 * * *',
      autoBackupRetention: 7,
      frameAncestors: [],
      hasApiKey: false,
      homeAssistant: { url: null, hasToken: false, ignored: [] },
    });
    const { user } = renderSettings();
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    const rows = () =>
      screen.getAllByRole('button', {
        name: /Z-Wave JS UI|Matter device lookup|Home Assistant|Your own scripts/,
      });
    expect(rows().map((r) => r.querySelector('.text-sm')!.textContent)).toEqual([
      'Z-Wave JS UI',
      'Matter device lookup',
      'Home Assistant',
      'Your own scripts',
    ]);
    // What's set on the server says On or Off.
    await waitFor(() => expect(rows()[1]!.textContent).toContain('On'));
    expect(rows()[2]!.textContent).toContain('Off');

    await user.click(rows()[2]!);
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Home Assistant');
    expect(screen.getByText(/set FRAME_ANCESTORS on the container/)).toBeTruthy();
    expect(screen.queryByText('Z-Wave JS UI')).toBeNull();
    // How to open a device's codes from a dashboard, with a card that links to this server.
    expect(screen.getByText(/No devices are linked to Home Assistant yet/)).toBeTruthy();
    expect(screen.getByText(/\/#device\/homeassistant\/\{\{ device_id\('light\.pantry'\) \}\}/)).toBeTruthy();

    // The page's own way back, not the sidebar's.
    await user.click(
      within(screen.getByRole('region', { name: 'Home Assistant' })).getByRole('button', { name: 'Integrations' })
    );
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Integrations');
    await user.click(screen.getByRole('button', { name: /Matter device lookup/ }));
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Matter device lookup');
    expect((await screen.findByRole('switch', { name: 'Look up maker and model' })).getAttribute('aria-checked')).toBe(
      'true'
    );
  });

  it('connects to Home Assistant, then links devices it matched and ones picked by hand', async () => {
    const HA = 'http://ha.local:8123';
    const ids = { lock: 'a'.repeat(32), lamp: 'b'.repeat(32), hub: 'c'.repeat(32), phone: 'd'.repeat(32) };
    const lock = makeDevice({
      id: 'lock',
      name: 'Front door',
      serialNumber: 'SN-12345',
      codes: [matterCode('3497-011-2332')],
    });
    const lamp = makeDevice({ id: 'lamp', name: 'Reading lamp', codes: [matterCode('1003-040-6858')] });
    vi.mocked(api.saveHomeAssistant).mockResolvedValue({ url: HA, hasToken: true, ignored: [] });
    vi.mocked(api.testHomeAssistant).mockResolvedValue({ version: '2026.12.1', deviceCount: 4 });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: HA,
      version: '2026.12.1',
      devices: [
        {
          id: ids.lock,
          name: 'Lock',
          manufacturer: 'Yale',
          model: null,
          serialNumber: 'sn12345',
          area: null,
          integration: 'zwave_js',
        },
        {
          id: ids.lamp,
          name: 'Hue go',
          manufacturer: 'Signify',
          model: 'LLC020',
          serialNumber: null,
          area: 'Office',
          integration: 'hue',
        },
        {
          id: ids.hub,
          name: 'Bridge',
          manufacturer: 'Signify',
          model: 'BSB002',
          serialNumber: null,
          area: null,
          integration: 'hue',
        },
        {
          id: ids.phone,
          name: 'Pixel',
          manufacturer: 'Google',
          model: 'Pixel 9',
          serialNumber: null,
          area: null,
          integration: 'mobile_app',
        },
      ],
    });
    vi.mocked(api.linkHomeAssistantDevices).mockResolvedValue({
      linked: 2,
      results: [
        { deviceId: 'lock', haDeviceId: ids.lock, outcome: 'linked', existingDeviceId: null },
        { deviceId: 'lamp', haDeviceId: ids.lamp, outcome: 'linked', existingDeviceId: null },
      ],
    });
    const { user } = renderSettings([lock, lamp]);
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Home Assistant/ }));

    await user.type(await screen.findByLabelText('Address'), `${HA}/lovelace/0`);
    await user.type(screen.getByLabelText('Long-lived access token'), 'token');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.saveHomeAssistant).toHaveBeenCalledWith({ url: `${HA}/lovelace/0`, token: 'token' });
    expect(await screen.findByText('Connected to Home Assistant 2026.12.1, with 4 devices.')).toBeTruthy();
    expect(api.testHomeAssistant).toHaveBeenCalledWith({});

    await user.click(screen.getByRole('button', { name: 'Match devices' }));
    // Tabs say what's in each, and it opens on the suggestions.
    const tabs = await screen.findByRole('tablist', { name: 'Devices to match' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((t) => t.textContent)
    ).toEqual(['Suggested1', 'Pick by hand1', 'Linked', 'Not in PairBasket']);
    // The summary: how far linking has got here, and what Home Assistant has.
    const progress = screen.getByRole('progressbar', { name: 'Devices linked to Home Assistant' });
    expect(progress.getAttribute('aria-valuenow')).toBe('0');
    expect(progress.getAttribute('aria-valuemax')).toBe('2');
    expect(screen.getByText('2 devices left to link.')).toBeTruthy();
    expect(screen.getByText(/can have codes \(Matter, Z-Wave, HomeKit\)/).textContent).toMatch(/^1 can have codes/);
    const suggested = screen.getByRole('tabpanel', { name: 'Suggested' });
    expect(within(suggested).getByText('Front door')).toBeTruthy();
    expect(within(suggested).getByText('Same serial number')).toBeTruthy();
    expect(within(suggested).getByRole('checkbox', { name: 'Select Front door' })).toHaveProperty('checked', true);

    // No suggestion for the lamp: it's found in the picker, by search, once Any protocol is ticked.
    await user.click(within(tabs).getByRole('tab', { name: /Pick by hand/ }));
    await user.click(screen.getByRole('button', { name: 'Home Assistant device for Reading lamp' }));
    const picker = screen.getByRole('dialog', { name: 'Choose its Home Assistant device' });
    // The lock is chosen for the front door, so it's left out while Hide linked is on.
    expect(within(within(picker).getByRole('listbox')).queryByRole('option', { name: /Lock/ })).toBeNull();
    await user.keyboard('hue');
    expect(within(picker).getByText(/Nothing matches\. Tick Any protocol for devices without codes/)).toBeTruthy();
    await user.click(within(picker).getByRole('checkbox', { name: 'Any protocol' }));
    const list = within(picker).getByRole('listbox');
    expect(within(list).getAllByRole('option').map(shownText)).toEqual([
      'BridgeSignify BSB002 · hue',
      'Hue goOffice · Signify LLC020 · hue',
    ]);
    // The arrow keys move through the list from the search box, and Enter picks.
    await user.click(within(picker).getByRole('combobox', { name: 'Search' }));
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.queryByRole('dialog', { name: 'Choose its Home Assistant device' })).toBeNull();
    // Side by side: the device here on the left, its Home Assistant device on the right.
    const lampMatch = screen.getByRole('button', { name: 'Home Assistant device for Reading lamp' });
    expect(within(lampMatch).getByText('Hue go')).toBeTruthy();
    expect(within(lampMatch).getByText('Office · Signify LLC020 · hue')).toBeTruthy();
    expect(within(lampMatch).getByText('In Home Assistant')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Select Reading lamp' })).toHaveProperty('checked', true);
    // The footer names the other tab when some selected rows are on it.
    expect(
      screen.getByText(
        (_, el) =>
          el?.getAttribute('aria-live') === 'polite' && /selected \(1 on Suggested\)/.test(el.textContent ?? '')
      )
    ).toBeTruthy();

    // Home Assistant's devices with no device here: only ones that can have codes, unless the others are included.
    await user.click(within(tabs).getByRole('tab', { name: /Not in PairBasket/ }));
    const missing = screen.getByRole('tabpanel', { name: 'Not in PairBasket' });
    expect(within(missing).queryByText('Bridge')).toBeNull();
    await user.click(within(missing).getByRole('checkbox', { name: 'Any protocol' }));
    expect(within(missing).getByText('Bridge')).toBeTruthy();
    expect(within(missing).getByText('Pixel')).toBeTruthy();
    expect(within(missing).queryByText('Hue go')).toBeNull();

    vi.mocked(api.listDevices).mockResolvedValue([
      { ...lock, external: [{ source: 'homeassistant', id: ids.lock }] },
      { ...lamp, external: [{ source: 'homeassistant', id: ids.lamp }] },
    ]);
    await user.click(screen.getByRole('button', { name: 'Link 2 devices' }));
    expect(api.linkHomeAssistantDevices).toHaveBeenCalledWith([
      { deviceId: 'lock', haDeviceId: ids.lock },
      { deviceId: 'lamp', haDeviceId: ids.lamp },
    ]);
    // Their blanks are filled from Home Assistant as they're linked.
    expect(
      await screen.findByText('Linked 2 devices to Home Assistant. Filled in blanks on 2 devices from Home Assistant.')
    ).toBeTruthy();
    expect(vi.mocked(api.updateDevice).mock.calls).toEqual([
      ['lock', { manufacturer: 'Yale' }],
      ['lamp', { manufacturer: 'Signify', model: 'LLC020' }],
    ]);
    // With nothing left to link, it opens on Linked and offers only Done.
    expect(await screen.findByRole('tabpanel', { name: 'Linked' })).toBeTruthy();
    expect(screen.getByText(/Every device here is linked/)).toBeTruthy();
    expect(
      screen.getByRole('progressbar', { name: 'Devices linked to Home Assistant' }).getAttribute('aria-valuenow')
    ).toBe('2');
    expect(screen.queryByRole('button', { name: /^Link/ })).toBeNull();
  });

  it('links one device at a time, keeping the choices made for the others', async () => {
    const HA = 'http://ha.local:8123';
    const [plugId, lampId] = ['a'.repeat(32), 'b'.repeat(32)];
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      homeAssistant: { url: HA, hasToken: true, ignored: [] },
    });
    const haDevice = (id: string, name: string, model: string) => ({
      id,
      name,
      manufacturer: 'Eve',
      model,
      serialNumber: null,
      area: null,
      integration: 'matter',
    });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: HA,
      version: '2026.12.1',
      devices: [haDevice(plugId, 'Kettle plug', 'Energy'), haDevice(lampId, 'Desk lamp', 'Light')],
    });
    vi.mocked(api.linkHomeAssistantDevices).mockResolvedValue({
      linked: 1,
      results: [{ deviceId: 'kettle', haDeviceId: plugId, outcome: 'linked', existingDeviceId: null }],
    });
    const kettle = makeDevice({ id: 'kettle', name: 'Kettle plug', manufacturer: 'Eve', model: 'Energy' });
    const lamp = makeDevice({ id: 'lamp', name: 'Desk lamp', manufacturer: 'Eve', model: 'Light' });
    const { user } = renderSettings([kettle, lamp]);
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Home Assistant/ }));
    await user.click(await screen.findByRole('button', { name: 'Match devices' }));
    const tabs = await screen.findByRole('tablist', { name: 'Devices to match' });

    // Unticking the lamp is a choice kept after the kettle is linked on its own.
    await user.click(screen.getByRole('checkbox', { name: 'Select Desk lamp' }));
    const selectAll = () => screen.getByRole('checkbox', { name: 'Select all' });
    expect(selectAll()).toHaveProperty('indeterminate', true);
    expect(screen.getByText('(1 selected)')).toBeTruthy();
    vi.mocked(api.listDevices).mockResolvedValue([
      { ...kettle, external: [{ source: 'homeassistant', id: plugId }] },
      lamp,
    ]);
    await user.click(screen.getByRole('button', { name: 'Link Kettle plug now' }));
    expect(api.linkHomeAssistantDevices).toHaveBeenCalledWith([{ deviceId: 'kettle', haDeviceId: plugId }]);
    expect(await screen.findByText('Kettle plug is linked to Home Assistant’s Kettle plug.')).toBeTruthy();
    await waitFor(() =>
      expect(
        within(tabs)
          .getAllByRole('tab')
          .map((t) => t.textContent)
      ).toEqual(['Suggested1', 'Pick by hand', 'Linked1', 'Not in PairBasket'])
    );
    expect(screen.queryByText('Link Kettle plug now')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Select Desk lamp' })).toHaveProperty('checked', false);
    expect(screen.getByText(/Select matches to link them together/)).toBeTruthy();

    // Select all selects the rows on this tab; Clear unselects them everywhere.
    await user.click(selectAll());
    expect(screen.getByRole('checkbox', { name: 'Select Desk lamp' })).toHaveProperty('checked', true);
    expect(screen.getByRole('button', { name: 'Link 1 device' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(selectAll()).toHaveProperty('checked', false);
    // Clear match in the picker takes the lamp's choice back.
    await user.click(screen.getByRole('button', { name: 'Home Assistant device for Desk lamp' }));
    const lampPicker = screen.getByRole('dialog', { name: 'Choose its Home Assistant device' });
    // Its choice now is marked in the list, which comes in groups, likeliest first.
    expect(
      within(lampPicker).getByRole('option', { selected: true }).querySelector('[aria-label="Chosen now"]')
    ).toBeTruthy();
    expect(
      within(lampPicker)
        .getAllByRole('group')
        .map((g) => g.getAttribute('aria-label'))[0]
    ).toBe('Best matches');
    await user.click(within(lampPicker).getByRole('button', { name: 'Clear match' }));
    expect(screen.getByRole('button', { name: 'Home Assistant device for Desk lamp' }).textContent).toContain(
      'Choose its Home Assistant device…'
    );
    expect(screen.getByRole('checkbox', { name: 'Select Desk lamp' })).toHaveProperty('disabled', true);
  });

  it('ignores Home Assistant devices on the server, and moves ones hidden in this browser there', async () => {
    const HA = 'http://ha.local:8123';
    const [plugId, fanId] = ['a'.repeat(32), 'b'.repeat(32)];
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      homeAssistant: { url: HA, hasToken: true, ignored: [] },
    });
    const haDevice = (id: string, name: string) => ({
      id,
      name,
      manufacturer: 'Eve',
      model: null,
      serialNumber: null,
      area: null,
      integration: 'matter',
    });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: HA,
      version: '2026.12.1',
      devices: [haDevice(plugId, 'Kettle plug'), haDevice(fanId, 'Desk fan')],
    });
    // The server's list, changed as asked.
    let onServer: string[] = [];
    vi.mocked(api.ignoreHomeAssistantDevices).mockImplementation(async ({ add = [], remove = [] }) => {
      onServer = [...new Set([...onServer, ...add])].filter((id) => !remove.includes(id)).sort();
      return { url: HA, hasToken: true, ignored: onServer };
    });
    // Hidden in this browser before the list moved to the server.
    localStorage.setItem('pb.homeAssistant.hidden', JSON.stringify([fanId]));
    const { user } = renderSettings([]);
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Home Assistant/ }));
    await user.click(await screen.findByRole('button', { name: 'Match devices' }));

    await waitFor(() => expect(api.ignoreHomeAssistantDevices).toHaveBeenCalledWith({ add: [fanId] }));
    await waitFor(() => expect(localStorage.getItem('pb.homeAssistant.hidden')).toBeNull());
    const tabs = screen.getByRole('tablist', { name: 'Devices to match' });
    await user.click(within(tabs).getByRole('tab', { name: /Not in PairBasket/ }));
    const missing = screen.getByRole('tabpanel', { name: 'Not in PairBasket' });
    expect(within(tabs).getByRole('tab', { name: /Not in PairBasket/ }).textContent).toBe('Not in PairBasket1');
    expect(within(missing).queryByText('Desk fan')).toBeNull();
    expect(screen.getByText(/1 can have codes \(Matter, Z-Wave, HomeKit\), besides 1 ignored/)).toBeTruthy();

    // Ignore takes it out of the list and the counts; Show ignored lists them, to take back.
    // Each row has one button, Add, and the rest in its ⋯ menu.
    expect(within(missing).getByRole('button', { name: 'Add Kettle plug to PairBasket' })).toBeTruthy();
    await user.click(within(missing).getByRole('button', { name: 'More for Kettle plug' }));
    const menu = within(missing).getByRole('menu');
    expect(
      within(menu)
        .getByRole('menuitem', { name: /Open in Home Assistant/ })
        .getAttribute('target')
    ).toBe('_blank');
    await user.click(within(menu).getByRole('menuitem', { name: /^Ignore/ }));
    expect(api.ignoreHomeAssistantDevices).toHaveBeenLastCalledWith({ add: [plugId] });
    await waitFor(() =>
      expect(within(tabs).getByRole('tab', { name: /Not in PairBasket/ }).textContent).toBe('Not in PairBasket')
    );
    await user.click(within(missing).getByRole('button', { name: 'Show ignored (2)' }));
    expect(within(missing).getByText('Desk fan')).toBeTruthy();
    expect(within(missing).getByText('Kettle plug')).toBeTruthy();
    await user.click(
      within(within(missing).getByText('Desk fan').closest('li')!).getByRole('button', {
        name: 'Stop ignoring Desk fan',
      })
    );
    expect(api.ignoreHomeAssistantDevices).toHaveBeenLastCalledWith({ remove: [fanId] });
    await waitFor(() => expect(within(missing).queryByText('Desk fan')).toBeNull());
    await user.click(within(missing).getByRole('button', { name: 'Back to the list' }));
    expect(within(missing).getByText('Desk fan')).toBeTruthy();
  });

  it('flags links to Home Assistant devices that are gone, and links from Home Assistant’s side', async () => {
    const HA = 'http://ha.local:8123';
    const plugId = 'e'.repeat(32);
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      homeAssistant: { url: HA, hasToken: true, ignored: [] },
    });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: HA,
      version: '2026.12.1',
      devices: [
        {
          id: plugId,
          name: 'Kettle plug',
          manufacturer: 'Eve',
          model: 'Energy',
          serialNumber: null,
          area: null,
          integration: 'matter',
        },
      ],
    });
    vi.mocked(api.linkHomeAssistantDevices).mockResolvedValue({
      linked: 1,
      results: [{ deviceId: 'kettle', haDeviceId: plugId, outcome: 'linked', existingDeviceId: null }],
    });
    const old = makeDevice({
      id: 'old',
      name: 'Old lamp',
      external: [{ source: 'homeassistant', id: 'f'.repeat(32) }],
    });
    const kettle = makeDevice({ id: 'kettle', name: 'Kettle', codes: [matterCode('3497-011-2332')] });
    const { user } = renderSettings([old, kettle]);
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Home Assistant/ }));
    await user.click(await screen.findByRole('button', { name: 'Match devices' }));

    expect(
      await screen.findByText(/1 device is linked to a Home Assistant device that isn’t there anymore/)
    ).toBeTruthy();
    const tabs = screen.getByRole('tablist', { name: 'Devices to match' });
    await user.click(within(tabs).getByRole('tab', { name: /Pick by hand/ }));
    const byHand = screen.getByRole('tabpanel', { name: 'Pick by hand' });
    expect(within(byHand).getByText('Its Home Assistant device is gone')).toBeTruthy();
    // A row waiting for a choice isn't faded like a skipped one; only its Link is off.
    const waiting = within(byHand).getByText('Its Home Assistant device is gone').closest('li')!;
    expect(waiting.querySelector('.opacity-55')).toBeNull();
    expect(within(waiting).getByRole('button', { name: /^Link .* now$/ })).toHaveProperty('disabled', true);

    await user.click(within(tabs).getByRole('tab', { name: /Not in PairBasket/ }));
    // Link sits beside Add, so linking reads as a choice as plain as adding.
    await user.click(screen.getByRole('button', { name: 'Link Kettle plug to a device here' }));
    const picker = screen.getByRole('dialog', { name: 'Choose the device here' });
    await user.click(within(within(picker).getByRole('listbox')).getByRole('option', { name: /^Kettle/ }));
    expect(api.linkHomeAssistantDevices).toHaveBeenCalledWith([{ deviceId: 'kettle', haDeviceId: plugId }]);
    // Its empty maker and model are filled from the Home Assistant device as it's linked.
    expect(
      await screen.findByText(
        'Kettle is linked to Home Assistant’s Kettle plug. Filled in blanks on 1 device from Home Assistant.'
      )
    ).toBeTruthy();
    expect(api.updateDevice).toHaveBeenCalledWith('kettle', { manufacturer: 'Eve', model: 'Energy' });
  });

  it('matches Z-Wave devices by the codes on Home Assistant’s SmartStart list, and adds one with its code', async () => {
    const HA = 'http://ha.local:8123';
    const SAVED = '58159-12345-23456-34567-45678-56789-01234-12345';
    const NEW = '11111-22222-33333-44444-55555-66666-77777-88888';
    const zwave = (id: string, name: string, zwaveDsk?: string) => ({
      id,
      name,
      manufacturer: 'Zooz',
      model: 'ZEN71',
      serialNumber: null,
      area: null,
      integration: 'zwave_js',
      ...(zwaveDsk ? { zwaveDsk } : {}),
    });
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      homeAssistant: { url: HA, hasToken: true, ignored: [] },
    });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: HA,
      version: '2026.12.1',
      devices: [zwave('e'.repeat(32), 'Node 8', SAVED), zwave('f'.repeat(32), 'Living fan', NEW)],
      smartStart: { status: 'read', codes: 2 },
    });
    vi.mocked(api.parsePayload).mockResolvedValue({
      inputType: 'manual',
      code: { protocol: 'zwave', qrPayload: null, manualCode: NEW, decoded: null },
      allPayloads: [],
      dcl: null,
      duplicateDeviceId: null,
      duplicateBlocking: false,
    });
    const hall = makeDevice({
      id: 'hall',
      name: 'Hall switch',
      codes: [
        {
          id: 'z1',
          protocol: 'zwave',
          qrPayload: null,
          manualCode: SAVED,
          decoded: null,
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    });
    const { user } = renderSettings([hall]);
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Home Assistant/ }));
    await user.click(await screen.findByRole('button', { name: 'Match devices' }));

    // What Home Assistant's codes are, and where they come from.
    expect(await screen.findByText(/Home Assistant has the Z-Wave code \(DSK\) of 2 devices/)).toBeTruthy();
    // The same code is the surest match, whatever the names.
    const suggested = screen.getByRole('tabpanel', { name: 'Suggested' });
    expect(within(suggested).getByText('Same Z-Wave code')).toBeTruthy();
    expect(within(suggested).getByText('Node 8')).toBeTruthy();

    const tabs = screen.getByRole('tablist', { name: 'Devices to match' });
    await user.click(within(tabs).getByRole('tab', { name: /Not in PairBasket/ }));
    const missing = screen.getByRole('tabpanel', { name: 'Not in PairBasket' });
    expect(within(missing).getByText('Z-Wave code')).toBeTruthy();
    await user.click(within(missing).getByRole('button', { name: 'Add Living fan to PairBasket' }));
    expect(api.parsePayload).toHaveBeenCalledWith(NEW, 'zwave');
    // Opens on the details, with the code in place and the name filled in.
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(NEW)).toBeTruthy();
    expect(within(dialog).getByDisplayValue('Living fan')).toBeTruthy();
  });

  it('links and imports Z-Wave devices in one go, after a preview of what happens to each', async () => {
    const HA = 'http://ha.local:8123';
    const dsk = (n: number) => `${String(10000 + n)}-12345-23456-34567-45678-56789-01234-12345`;
    const ha = (n: number, name: string, fields: Record<string, unknown> = {}) => ({
      id: n.toString(16).padStart(32, '0'),
      name,
      manufacturer: 'Zooz',
      model: 'ZEN71',
      serialNumber: null,
      area: 'Office',
      integration: 'zwave_js',
      zwaveDsk: dsk(n),
      ...fields,
    });
    const zwaveSaved = (manualCode: string) => ({
      id: `z-${manualCode}`,
      protocol: 'zwave' as const,
      qrPayload: null,
      manualCode,
      decoded: null,
      createdAt: '2026-11-01T00:00:00.000Z',
    });
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      homeAssistant: { url: HA, hasToken: true, ignored: [] },
    });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: HA,
      version: '2026.12.1',
      devices: [
        ha(1, 'Node 8'),
        ha(2, 'Desk light'),
        ha(3, 'Living fan', { area: 'Living room' }),
        ha(4, 'Porch light'),
        ha(5, 'Hue lamp', { integration: 'hue', zwaveDsk: undefined, manufacturer: 'Signify' }),
      ],
      smartStart: { status: 'read', codes: 4 },
    });
    vi.mocked(api.linkHomeAssistantDevices).mockImplementation(async (links) => ({
      linked: links.length,
      results: links.map((l) => ({ ...l, outcome: 'linked' as const, existingDeviceId: null })),
    }));
    const importAnswer = (dryRun: boolean) => ({
      dryRun,
      strategy: 'skip' as const,
      source: 'homeassistant',
      totalInFile: 2,
      counts: { new: 1, saved: 0, updated: 0, inTrash: 0, restored: 0, invalid: 0, repeat: 0, check: 1 },
      areasCreated: 1,
      categoriesCreated: 0,
      entries: [
        {
          index: 0,
          id: ha(3, '').id,
          source: 'homeassistant',
          name: 'Living fan',
          outcome: 'new' as const,
          reason: null,
          deviceId: dryRun ? null : 'new-fan',
        },
        {
          index: 1,
          id: ha(4, '').id,
          source: 'homeassistant',
          name: 'Porch light',
          outcome: 'check' as const,
          reason: 'A saved device has this code under another id: x.',
          deviceId: 'shed',
        },
      ],
    });
    vi.mocked(api.importDevices).mockImplementation(async (_devices, opts) => importAnswer(opts.dryRun));
    // Matched by its code; and one matched by name and area, with no Z-Wave code yet.
    const hall = makeDevice({ id: 'hall', name: 'Hall switch', codes: [zwaveSaved(dsk(1))] });
    const desk = makeDevice({
      id: 'desk',
      name: 'Desk light',
      areaId: 'area-office',
      codes: [matterCode('3497-011-2332')],
    });
    const { user } = renderSettings([hall, desk]);
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Home Assistant/ }));
    await user.click(await screen.findByRole('button', { name: 'Match devices' }));

    const tabs = await screen.findByRole('tablist', { name: 'Devices to match' });
    await user.click(within(tabs).getByRole('tab', { name: /Not in PairBasket/ }));
    const missing = screen.getByRole('tabpanel', { name: 'Not in PairBasket' });
    // Only those with a code can be ticked.
    expect(within(missing).queryByRole('checkbox', { name: 'Import Hue lamp' })).toBeNull();
    await user.click(within(missing).getByRole('checkbox', { name: 'Select all with a Z-Wave code (2)' }));
    expect(within(missing).getByRole('checkbox', { name: 'Import Living fan' })).toHaveProperty('checked', true);
    // Ticked is decided: no Add, and its menu only opens it in Home Assistant, until it's unticked.
    const fanRow = within(missing).getByText('Living fan').closest('li')!;
    expect(within(fanRow).getByText('Will be imported')).toBeTruthy();
    expect(within(fanRow).queryByRole('button', { name: 'Add Living fan to PairBasket' })).toBeNull();
    await user.click(within(fanRow).getByRole('button', { name: 'More for Living fan' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open in Home Assistant']);
    await user.keyboard('{Escape}');
    await user.click(within(fanRow).getByRole('checkbox', { name: 'Import Living fan' }));
    expect(within(fanRow).getByRole('button', { name: 'Add Living fan to PairBasket' })).toBeTruthy();
    await user.click(within(fanRow).getByRole('checkbox', { name: 'Import Living fan' }));

    await user.click(screen.getByRole('button', { name: 'Link 2 · Import 2' }));
    // A dry run first, then what will happen, asked about.
    expect(api.importDevices).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: ha(3, '').id,
          name: 'Living fan',
          area: 'Living room',
          codes: [{ payload: dsk(3), protocol: 'zwave' }],
        }),
        expect.objectContaining({ id: ha(4, '').id, name: 'Porch light' }),
      ],
      { dryRun: true, strategy: 'skip', source: 'homeassistant' }
    );
    const ask = await screen.findByRole('alertdialog', { name: 'Link 2 · Import 2?' });
    expect(within(ask).getByText('Link 2 devices to their Home Assistant device.')).toBeTruthy();
    expect(within(ask).getByText(/Add 1 new device, with its Z-Wave code/)).toBeTruthy();
    expect(within(ask).getByText(/Create 1 area/)).toBeTruthy();
    expect(within(ask).getByText(/Skip Porch light \(A saved device has this code under another id: x\)/)).toBeTruthy();
    expect(api.linkHomeAssistantDevices).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole('button', { name: 'Link and import' }));

    expect(await screen.findByText(/Imported 1 device with its Z-Wave code\. Added 1 area\./)).toBeTruthy();
    expect(api.linkHomeAssistantDevices).toHaveBeenCalledWith([
      { deviceId: 'hall', haDeviceId: ha(1, '').id },
      { deviceId: 'desk', haDeviceId: ha(2, '').id },
    ]);
    // Linking leaves a device's codes as they are, even one without a Z-Wave code.
    expect(api.updateDevice).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ codes: expect.anything() })
    );
    expect(api.importDevices).toHaveBeenLastCalledWith(expect.any(Array), {
      dryRun: false,
      strategy: 'skip',
      source: 'homeassistant',
    });
  });

  it('says why Z-Wave codes weren’t read with a token that isn’t an administrator’s', async () => {
    const HA = 'http://ha.local:8123';
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      homeAssistant: { url: HA, hasToken: true, ignored: [] },
    });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: HA,
      version: '2026.12.1',
      devices: [],
      smartStart: { status: 'notAdmin', codes: 0 },
    });
    const { user } = renderSettings([makeDevice()]);
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Home Assistant/ }));
    await user.click(await screen.findByRole('button', { name: 'Match devices' }));
    expect(await screen.findByText(/its token isn’t an administrator’s/)).toBeTruthy();
  });

  it('shows how to send codes from a script, for this server, with examples that import as written', async () => {
    vi.mocked(api.getSettings).mockResolvedValue({
      authMode: 'apikey',
      autoJsonMirror: true,
      mirrorLastSyncedAt: null,
      mirrorExists: false,
      dclLookupEnabled: false,
      autoBackupCron: '0 3 * * *',
      autoBackupRetention: 7,
      frameAncestors: [],
      hasApiKey: true,
      homeAssistant: { url: null, hasToken: false, ignored: [] },
    });
    const { user } = renderSettings();
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(nav().getByRole('button', { name: /Integrations/ }));
    await user.click(screen.getByRole('button', { name: /Your own scripts/ }));
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Your own scripts');

    // The commands name this server, and send the key it asks for.
    await user.click(await screen.findByRole('button', { name: 'Copy command to add one device' }));
    const command = writeText.mock.lastCall![0];
    expect(command).toContain(`curl -X POST "${window.location.origin}/api/v1/devices"`);
    expect(command).toContain('Authorization: Bearer <key>');

    // The list example is one the script import takes, sent to the preview.
    await user.click(screen.getByRole('button', { name: 'Copy command to preview a list of devices' }));
    const list = writeText.mock.lastCall![0];
    expect(list).toContain('/api/v1/import/devices?source=my-sheet&dryRun=true');
    const devices = ScriptImportRequestSchema.parse(JSON.parse(/-d '([\s\S]*)'$/.exec(list)![1]!));
    expect(devices).toMatchObject([{ id: 'pantry-light', area: 'Kitchen' }, { name: 'Desk lamp' }]);

    // Its example response is one the server could send.
    await user.click(screen.getByRole('button', { name: 'Copy example response' }));
    const answer = ScriptImportResultSchema.parse(JSON.parse(writeText.mock.lastCall![0]));
    expect(answer.entries.map((e) => e.outcome)).toEqual(['new', 'saved']);
  });

  describe('importing a list of devices', () => {
    const devices = [
      { id: 'pantry-light', codes: [{ payload: '1003-040-6858' }], name: 'Pantry light', area: 'Kitchen' },
      { codes: [{ payload: '031-45-154', protocol: 'homekit' as const }], name: 'Bridge' },
      { codes: [{ payload: '3497-011-2332' }], name: 'Desk lamp' },
    ];
    const counts = { new: 0, saved: 0, updated: 0, inTrash: 0, restored: 0, invalid: 0, repeat: 0, check: 0 };
    const answer = (strategy: 'skip' | 'overwrite', saved: 'saved' | 'updated'): ScriptImportResult => ({
      dryRun: true,
      strategy,
      source: '',
      totalInFile: 3,
      counts: { ...counts, new: 1, check: 1, [saved]: 1 },
      areasCreated: 1,
      categoriesCreated: 0,
      entries: [
        {
          index: 0,
          id: 'pantry-light',
          source: 'homeassistant',
          name: 'Pantry light',
          outcome: 'new',
          reason: null,
          deviceId: null,
        },
        {
          index: 1,
          id: null,
          source: '',
          name: 'Bridge',
          outcome: 'check',
          reason: 'Several saved devices have this HomeKit code. Give the device an id to add it.',
          deviceId: 'd1',
        },
        { index: 2, id: null, source: '', name: 'Desk lamp', outcome: saved, reason: null, deviceId: 'd2' },
      ],
    });

    async function chooseList(user: ReturnType<typeof userEvent.setup>, contents: unknown, name = 'devices.json') {
      await user.click(nav().getByRole('button', { name: /Integrations/ }));
      await user.click(screen.getByRole('button', { name: /Your own scripts/ }));
      const file = new File([JSON.stringify(contents)], name, { type: 'application/json' });
      await user.upload(screen.getByLabelText('Choose a list of devices'), file);
    }

    it('previews each device in sections, and imports the ticked ones with the choice made', async () => {
      vi.mocked(api.importDevices).mockImplementation(async (_devices, { dryRun, strategy }) =>
        dryRun
          ? answer(strategy, strategy === 'skip' ? 'saved' : 'updated')
          : { ...answer(strategy, 'updated'), dryRun: false, counts: { ...counts, new: 1, updated: 1 } }
      );
      const { user } = renderSettings();
      await chooseList(user, devices);

      expect(await screen.findByText('Pantry light')).toBeTruthy();
      expect(screen.getByText('Kitchen · id pantry-light from homeassistant')).toBeTruthy();
      const titles = screen
        .getAllByRole('region')
        .map((r) => r.ariaLabel)
        .filter((t) => ['New', 'Will be updated', 'Needs checking', 'Already saved'].includes(t ?? ''));
      expect(titles).toEqual(['New', 'Needs checking', 'Already saved']);
      // A device PairBasket can't place says why, and can't be ticked.
      expect(screen.getByText(/Several saved devices have this HomeKit code/)).toBeTruthy();
      expect((screen.getByRole('checkbox', { name: /Bridge/ }) as HTMLInputElement).disabled).toBe(true);

      // Updating the devices already saved checks again, and makes them importable.
      await user.click(screen.getByRole('radio', { name: 'Update them with the file’s details' }));
      expect(await screen.findByRole('region', { name: 'Will be updated' })).toBeTruthy();
      expect(screen.getByText(/Codes are added, never removed/)).toBeTruthy();
      expect(vi.mocked(api.importDevices).mock.calls[1]![1]).toEqual({
        dryRun: true,
        strategy: 'overwrite',
        source: '',
      });

      // The file has ids, so it can say which system they're from, as a script does in ?source=.
      const sourceField = screen.getByLabelText('Default source (optional)');
      await user.type(sourceField, 'Home Assistant');
      expect(screen.getByText(/A source is up to 100 letters/)).toBeTruthy();
      await user.keyboard('{Enter}');
      expect(api.importDevices).toHaveBeenCalledTimes(2);
      await user.clear(sourceField);
      await user.type(sourceField, 'HomeAssistant{Enter}');
      await waitFor(() => expect(api.importDevices).toHaveBeenCalledTimes(3));
      expect(vi.mocked(api.importDevices).mock.calls[2]![1]).toEqual({
        dryRun: true,
        strategy: 'overwrite',
        source: 'homeassistant',
      });

      await user.click(await screen.findByRole('button', { name: 'Import 2 devices' }));
      expect(vi.mocked(api.importDevices).mock.calls[3]).toEqual([
        [devices[0], devices[2]],
        { dryRun: false, strategy: 'overwrite', source: 'homeassistant' },
      ]);
      expect(await screen.findByText('Imported: 1 device added, 1 updated, 1 new area.')).toBeTruthy();
      expect(refreshed()).toEqual(['areas', 'backups', 'categories', 'devices', 'meta', 'tags', 'trash']);
    });

    it('links the file’s ids to devices already saved, and can’t be cancelled mid-import', async () => {
      const withId = [devices[0], devices[1], { ...devices[2], id: 'desk-lamp' }];
      const preview = answer('skip', 'saved');
      preview.entries[2] = { ...preview.entries[2]!, id: 'desk-lamp' };
      let finish!: (result: ScriptImportResult) => void;
      vi.mocked(api.importDevices).mockImplementation(async (_devices, { dryRun }) =>
        dryRun ? preview : new Promise<ScriptImportResult>((resolve) => (finish = resolve))
      );
      const { user } = renderSettings();
      await chooseList(user, withId);

      await user.click(await screen.findByRole('button', { name: 'Import 1 device' }));
      // The saved desk lamp goes too, so its id is linked, as a script sending the file would.
      expect(vi.mocked(api.importDevices).mock.calls[1]).toEqual([
        [withId[0], withId[2]],
        { dryRun: false, strategy: 'skip', source: '' },
      ]);
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
      finish({ ...preview, dryRun: false, counts: { ...counts, new: 1, saved: 1 } });
      expect(await screen.findByText('Imported: 1 device added, 1 new area.')).toBeTruthy();
    });

    it('asks for a default source only when a device with an id has none of its own', async () => {
      vi.mocked(api.importDevices).mockResolvedValue(answer('skip', 'saved'));
      const { user } = renderSettings();
      await chooseList(user, [{ ...devices[0], source: 'homeassistant' }, devices[1], devices[2]]);
      expect(await screen.findByText('Pantry light')).toBeTruthy();
      expect(screen.queryByLabelText('Default source (optional)')).toBeNull();
    });

    it('says so when the file isn’t a list of devices', async () => {
      const { user } = renderSettings();
      await chooseList(user, [{ name: 'No codes' }], 'vault.json');
      expect(await screen.findByText(/vault.json isn’t a list of devices/)).toBeTruthy();
      expect(api.importDevices).not.toHaveBeenCalled();
    });
  });

  it('imports the picked entries of a Z-Wave JS UI SmartStart export', async () => {
    const entries = [
      { dsk: '18234-50219-33781-04456-29903-61127-08845-52390', name: 'Front door lock', location: 'Entry' },
      { dsk: '40001-11111-22222-33333-44444-55555-00666-07777', name: 'Hallway switch' },
      { dsk: '00042-65535-00000-12345-54321-09876-11223-34455', label: 'ZEN32', manufacturer: 'Zooz' },
      { dsk: '51234-00001-00002-00003-00004-00005-00006-00007' },
    ];
    const preview: ZWaveJsUiImportResult = {
      dryRun: true,
      totalInFile: 4,
      added: 3,
      skipped: 1,
      restored: 0,
      invalid: 0,
      areasCreated: 1,
      entries: [
        {
          index: 0,
          name: 'Front door lock',
          location: 'Entry',
          manufacturer: null,
          model: null,
          pin: '18234',
          outcome: 'new',
        },
        {
          index: 1,
          name: 'Hallway switch',
          location: null,
          manufacturer: null,
          model: null,
          pin: '40001',
          outcome: 'saved',
        },
        { index: 2, name: 'ZEN32', location: null, manufacturer: 'Zooz', model: 'ZEN32', pin: '00042', outcome: 'new' },
        { index: 3, name: null, location: null, manufacturer: null, model: null, pin: '51234', outcome: 'new' },
      ],
    };
    vi.mocked(api.importZWaveJsUi)
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ ...preview, dryRun: false, added: 2, skipped: 0, entries: [] });
    const { user } = renderSettings();
    await openZWaveJsUi(user);

    const file = new File([JSON.stringify(entries)], 'provisioningEntries.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Choose a Z-Wave JS UI SmartStart export'), file);
    expect(await screen.findByText('Front door lock')).toBeTruthy();
    expect(vi.mocked(api.importZWaveJsUi).mock.calls[0]![1]).toEqual({ dryRun: true });
    expect(screen.getByText('Entry · PIN 18234')).toBeTruthy();
    // New entries on top, those already saved at the bottom; each section keeps the file's order.
    const sections = screen.getAllByRole('region').filter((r) => ['New', 'Already saved'].includes(r.ariaLabel ?? ''));
    expect(sections.map((r) => r.ariaLabel)).toEqual(['New', 'Already saved']);
    const names = (region: HTMLElement) =>
      within(region)
        .getAllByRole('checkbox')
        .map((c) => c.closest('label')!.querySelector('.text-sm')!.textContent);
    expect(names(sections[0]!)).toEqual(['Front door lock', 'ZEN32', 'Unnamed device']);
    expect(names(sections[1]!)).toEqual(['Hallway switch']);
    expect(screen.getByText('Unnamed device')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /Hallway switch/ }) as HTMLInputElement).disabled).toBe(true);

    await user.click(screen.getByRole('checkbox', { name: /ZEN32/ }));
    await user.click(screen.getByRole('button', { name: 'Import 2 devices' }));
    // Only the entries still ticked are sent.
    expect(vi.mocked(api.importZWaveJsUi).mock.calls[1]).toEqual([[entries[0], entries[3]], { dryRun: false }]);
    expect(await screen.findByText('Imported from Z-Wave JS UI: 2 devices added, 1 new area.')).toBeTruthy();
    expect(refreshed()).toEqual(['areas', 'backups', 'categories', 'devices', 'meta', 'tags', 'trash']);
  });

  it('says so when the file isn’t a Z-Wave JS UI export', async () => {
    const { user } = renderSettings();
    await openZWaveJsUi(user);
    const file = new File([JSON.stringify({ schemaVersion: 2 })], 'vault.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Choose a Z-Wave JS UI SmartStart export'), file);
    expect(await screen.findByText(/vault.json isn’t a Z-Wave JS UI SmartStart export/)).toBeTruthy();
    expect(api.importZWaveJsUi).not.toHaveBeenCalled();
  });

  it('takes a Z-Wave JS UI export dropped on the drop area', async () => {
    vi.mocked(api.importZWaveJsUi).mockResolvedValueOnce({
      dryRun: true,
      totalInFile: 1,
      added: 1,
      skipped: 0,
      restored: 0,
      invalid: 0,
      areasCreated: 0,
      entries: [
        {
          index: 0,
          name: 'Garage sensor',
          location: null,
          manufacturer: null,
          model: null,
          pin: '18234',
          outcome: 'new',
        },
      ],
    });
    const { user } = renderSettings();
    await openZWaveJsUi(user);
    const entries = [{ dsk: '18234-50219-33781-04456-29903-61127-08845-52390', name: 'Garage sensor' }];
    const file = new File([JSON.stringify(entries)], 'provisioningEntries.json', { type: 'application/json' });
    const zone = screen.getByText(/Drop provisioningEntries.json here/).closest('label')!;
    fireEvent.dragOver(zone, { dataTransfer: { files: [file], dropEffect: 'none' } });
    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    expect(await screen.findByText('Garage sensor')).toBeTruthy();
    expect(vi.mocked(api.importZWaveJsUi).mock.calls[0]).toEqual([entries, { dryRun: true }, expect.anything()]);
  });
});
