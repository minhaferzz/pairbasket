import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CATEGORIES, AREAS, makeDevice, makeMeta } from './fixtures.js';

vi.mock('../src/lib/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api.js')>();
  return {
    ...actual,
    api: {
      ...(await import('./apiMock.js')).reads(),
      getMeta: vi.fn(),
      listDevices: vi.fn(),
      listAreas: vi.fn(),
      listCategories: vi.fn(),
      listTags: vi.fn(),
      updateDevice: vi.fn(),
      deleteDevice: vi.fn(),
      bulkDeleteDevices: vi.fn(),
      restoreDevices: vi.fn(),
      mergeDevices: vi.fn(),
      // The Settings page
      getSettings: vi.fn(async () => ({
        authMode: 'none',
        hasApiKey: false,
        autoJsonMirror: true,
        dclLookupEnabled: false,
        autoBackupCron: '0 3 * * *',
        autoBackupRetention: 14,
      })),
      listBackups: vi.fn(async () => []),
      listTrash: vi.fn(async () => []),
      listPhoneKeys: vi.fn(async () => []),
      listHomeAssistantDevices: vi.fn(),
      readZWaveJsServerEntries: vi.fn(),
      importZWaveJsUi: vi.fn(),
      unlock: vi.fn(async () => ({ ok: true })),
    },
    // Captured so a test can play the part of a 401 arriving mid-session.
    setUnauthorizedHandler: vi.fn(),
  };
});
// Canvas QR rendering and the wasm scanner aren't available in jsdom, and aren't under test.
vi.mock('../src/components/QrDisplay.js', () => ({ QrDisplay: () => null }));
vi.mock('../src/lib/qrScanner.js', () => ({}));
vi.mock('../src/lib/labelCard.js', () => ({}));

import { App } from '../src/App.js';
import { ApiClientError } from '@pairbasket/shared';
import { focusManager } from '@tanstack/react-query';
import { api, setUnauthorizedHandler } from '../src/lib/api.js';

const lamp = makeDevice({ id: 'lamp', name: 'Desk Lamp', areaId: 'area-office' });
const plug = makeDevice({ id: 'plug', name: 'Kettle Plug', areaId: 'area-kitchen' });
const sensor = makeDevice({ id: 'sensor', name: 'Fridge Sensor', areaId: 'area-kitchen' });

beforeEach(() => {
  vi.mocked(api.getMeta).mockResolvedValue(makeMeta({ deviceCount: 3, trashRetentionDays: 14 }));
  vi.mocked(api.listDevices).mockResolvedValue([lamp, plug, sensor]);
  vi.mocked(api.listAreas).mockResolvedValue(AREAS);
  vi.mocked(api.listCategories).mockResolvedValue(CATEGORIES);
  vi.mocked(api.listTags).mockResolvedValue([]);
  vi.mocked(api.deleteDevice).mockResolvedValue({ ok: true });
  vi.mocked(api.restoreDevices).mockResolvedValue({ restored: ['lamp'], conflicts: [] });
});

async function renderApp(user = userEvent.setup()) {
  render(<App />);
  await screen.findByText('Desk Lamp');
  return user;
}

/** Answers the confirmation that's open with one of its buttons; returns what it said. */
async function answer(user: ReturnType<typeof userEvent.setup>, button: string): Promise<string> {
  const dialog = await screen.findByRole('alertdialog');
  const text = dialog.textContent ?? '';
  await user.click(within(dialog).getByRole('button', { name: button }));
  return text;
}

/** Opens a device's details, presses its Delete button, and answers the confirmation. */
async function deleteFromDetails(user: ReturnType<typeof userEvent.setup>, name: string, reply = 'Move to Trash') {
  await user.click(screen.getByText(name));
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  return answer(user, reply);
}

describe('App · delete and Undo', () => {
  it('asks first, moves the device to Trash, and offers Undo', async () => {
    const user = await renderApp();
    const question = await deleteFromDetails(user, 'Desk Lamp');

    expect(question).toContain('Move Desk Lamp to Trash?');
    expect(question).toContain('14 days'); // the server's retention, not a hard-coded 30
    expect(api.deleteDevice).toHaveBeenCalledWith('lamp');

    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('Moved Desk Lamp to Trash.');
    expect(within(toast).getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('does nothing when the confirmation is cancelled', async () => {
    const user = await renderApp();
    await deleteFromDetails(user, 'Desk Lamp', 'Cancel');

    expect(api.deleteDevice).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('Undo restores the device and reloads the vault', async () => {
    const user = await renderApp();
    await deleteFromDetails(user, 'Desk Lamp');
    const loadsBefore = vi.mocked(api.listDevices).mock.calls.length;

    await user.click(within(await screen.findByRole('status')).getByRole('button', { name: 'Undo' }));

    expect(api.restoreDevices).toHaveBeenCalledWith(['lamp']);
    await waitFor(() => expect(vi.mocked(api.listDevices).mock.calls.length).toBeGreaterThan(loadsBefore));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Undo explains a pairing-code conflict instead of failing silently', async () => {
    vi.mocked(api.restoreDevices).mockResolvedValue({
      restored: [],
      conflicts: [{ id: 'lamp', existingDeviceId: 'other' }],
    });
    const user = await renderApp();
    await deleteFromDetails(user, 'Desk Lamp');
    await user.click(within(await screen.findByRole('status')).getByRole('button', { name: 'Undo' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Restored 0 of 1');
    expect(alert.textContent).toContain('same pairing code');
  });

  it('a failed Undo says where the devices are', async () => {
    vi.mocked(api.restoreDevices).mockRejectedValue(new Error('Network down'));
    const user = await renderApp();
    await deleteFromDetails(user, 'Desk Lamp');
    await user.click(within(await screen.findByRole('status')).getByRole('button', { name: 'Undo' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Undo failed: Network down');
    expect(alert.textContent).toContain('Settings → Trash');
  });

  it('a failed delete shows an error and offers no Undo', async () => {
    vi.mocked(api.deleteDevice).mockRejectedValue(new Error('Vault is read-only'));
    const user = await renderApp();
    await deleteFromDetails(user, 'Desk Lamp');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't delete Desk Lamp: Vault is read-only");
    expect(within(alert).queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('the Undo offer stays for 10 seconds, while errors stay until dismissed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = await renderApp(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    await deleteFromDetails(user, 'Desk Lamp');
    await screen.findByRole('status');

    act(() => void vi.advanceTimersByTime(9_000));
    expect(screen.getByRole('status')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(1_500));
    expect(screen.queryByRole('status')).toBeNull();

    vi.mocked(api.deleteDevice).mockRejectedValue(new Error('Vault is read-only'));
    await deleteFromDetails(user, 'Kettle Plug');
    await screen.findByRole('alert');
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByRole('alert')).toBeTruthy();

    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('App · bulk selection', () => {
  async function selectDevices(user: ReturnType<typeof userEvent.setup>, names: string[]) {
    await user.click(screen.getByRole('button', { name: 'Select' }));
    for (const n of names) await user.click(screen.getByText(n));
  }

  function searchBox() {
    return screen.getByPlaceholderText('Search devices, areas, manual codes, notes...');
  }

  it('a device hidden by the search is dropped from the selection and is never deleted', async () => {
    vi.mocked(api.bulkDeleteDevices).mockResolvedValue({ deleted: 1 });
    const user = await renderApp();
    await selectDevices(user, ['Desk Lamp', 'Kettle Plug']);
    expect(screen.getByText('2 selected')).toBeTruthy();

    // "kitchen" matches the plug's area name, so the office lamp drops out of view.
    await user.type(searchBox(), 'kitchen');
    expect(screen.getByText('1 selected')).toBeTruthy();

    // Clearing the search brings the lamp back into view, but not into the selection.
    await user.clear(searchBox());
    expect(screen.getByText('1 selected')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^Delete$/ }));
    const question = await answer(user, 'Move to Trash');
    expect(question).toContain('Move 1 device to Trash?');
    expect(question).toContain('Kettle Plug');
    expect(question).not.toContain('Desk Lamp');
    expect(api.bulkDeleteDevices).toHaveBeenCalledWith(['plug']);
  });

  it('bulk delete offers one Undo that restores every device it moved', async () => {
    vi.mocked(api.bulkDeleteDevices).mockResolvedValue({ deleted: 2 });
    vi.mocked(api.restoreDevices).mockResolvedValue({ restored: ['plug', 'sensor'], conflicts: [] });
    const user = await renderApp();
    await selectDevices(user, ['Kettle Plug', 'Fridge Sensor']);
    await user.click(screen.getByRole('button', { name: /^Delete$/ }));
    await answer(user, 'Move to Trash');

    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('Moved 2 devices to Trash.');
    await user.click(within(toast).getByRole('button', { name: 'Undo' }));
    expect(vi.mocked(api.restoreDevices).mock.calls[0]![0].sort()).toEqual(['plug', 'sensor']);
  });

  it('a failed bulk delete says nothing was moved', async () => {
    vi.mocked(api.bulkDeleteDevices).mockRejectedValue(new Error('Server busy'));
    const user = await renderApp();
    await selectDevices(user, ['Kettle Plug']);
    await user.click(screen.getByRole('button', { name: /^Delete$/ }));
    await answer(user, 'Move to Trash');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Delete failed: Server busy. Nothing was moved.');
  });
});

describe('App · filters', () => {
  it('All clears every filter, and is only marked on when none is set', async () => {
    vi.mocked(api.listDevices).mockResolvedValue([
      lamp,
      plug,
      makeDevice({ id: 'old', name: 'Old Hub', status: 'retired' }),
    ]);
    const user = await renderApp();
    const all = screen.getByRole('button', { name: /^All/ });
    expect(all.getAttribute('aria-pressed')).toBe('true');

    await user.click(screen.getByRole('button', { name: /^Retired/ }));
    expect(screen.getByText('Old Hub')).toBeTruthy();
    // A filter is on (one All used to ignore): All is no longer marked.
    expect(all.getAttribute('aria-pressed')).toBe('false');

    await user.click(all);
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /^Retired/ }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText('Old Hub')).toBeNull();
  });
});

describe('App · loading', () => {
  it('a 401 shows the unlock screen, not an empty vault', async () => {
    vi.mocked(api.getMeta).mockRejectedValue(new ApiClientError(401, 'UNAUTHORIZED', 'Locked'));
    render(<App />);
    expect(await screen.findByRole('button', { name: /^unlock$/i })).toBeTruthy();
    expect(screen.queryByText(/no devices/i)).toBeNull();
  });

  it('signed out mid-session (the key was rotated): back to the unlock screen', async () => {
    await renderApp();
    const onUnauthorized = vi.mocked(setUnauthorizedHandler).mock.calls.at(-1)?.[0];
    expect(onUnauthorized).toBeTypeOf('function');
    act(() => onUnauthorized!());
    expect(await screen.findByRole('button', { name: /^unlock$/i })).toBeTruthy();
  });

  it('while signed out nothing is read, not even on coming back to the tab; unlocking reads the vault again', async () => {
    const user = await renderApp();
    const onUnauthorized = vi.mocked(setUnauthorizedHandler).mock.calls.at(-1)?.[0];
    const reads = vi.mocked(api.listDevices).mock.calls.length;
    act(() => onUnauthorized!());
    await screen.findByRole('button', { name: /^unlock$/i });

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(vi.mocked(api.listDevices).mock.calls.length).toBe(reads);

    await user.type(screen.getByLabelText(/API key/i), 'the-key');
    await user.click(screen.getByRole('button', { name: /^unlock$/i }));
    expect(await screen.findByText('Desk Lamp')).toBeTruthy();
    expect(vi.mocked(api.listDevices).mock.calls.length).toBeGreaterThan(reads);
    focusManager.setFocused(undefined);
  });

  it('a refresh that fails keeps the vault and any open dialog on screen, with a note', async () => {
    const user = await renderApp();
    await user.click(screen.getByText('Desk Lamp'));
    expect(screen.getByRole('dialog')).toBeTruthy();

    // Later, on flaky Wi-Fi: the tab comes back into focus and the refresh fails.
    vi.mocked(api.listDevices).mockRejectedValue(new Error('Network down'));
    const later = Date.now() + 60_000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      expect(await screen.findByText(/Couldn’t refresh from the server \(Network down\)/)).toBeTruthy();
    } finally {
      now.mockRestore();
      focusManager.setFocused(undefined);
    }
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByText("Couldn't reach PairBasket")).toBeNull();
  });

  it('any other load failure is shown as an error, not as an empty vault', async () => {
    vi.mocked(api.getMeta).mockRejectedValue(new Error('Could not reach the server'));
    render(<App />);
    expect(await screen.findByText(/Could not reach the server/)).toBeTruthy();
  });
});

describe('App · merge', () => {
  async function selectDevices(user: ReturnType<typeof userEvent.setup>, names: string[]) {
    await user.click(screen.getByRole('button', { name: 'Select' }));
    for (const n of names) await user.click(screen.getByText(n));
  }

  it('needs two devices, keeps the one you choose, and says where the other went', async () => {
    vi.mocked(api.mergeDevices).mockResolvedValue(makeDevice({ id: 'plug', name: 'Kettle Plug' }));
    const user = await renderApp();
    await selectDevices(user, ['Desk Lamp']);
    expect(screen.getByRole('button', { name: 'Merge' })).toHaveProperty('disabled', true);

    await user.click(screen.getByText('Kettle Plug'));
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    const dialog = screen.getByRole('dialog', { name: 'Merge 2 devices' });
    expect(within(dialog).getByText(/will have 2 codes \(Matter\)/)).toBeTruthy();

    await user.click(within(dialog).getByRole('radio', { name: /Kettle Plug/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Merge' }));
    expect(api.mergeDevices).toHaveBeenCalledWith('plug', ['lamp']);
    expect(
      await screen.findByText(/Merged into Kettle Plug\. The other device is in Trash as a backup\./)
    ).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Merge 2 devices' })).toBeNull();
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it('a failed merge stays open and says why', async () => {
    vi.mocked(api.mergeDevices).mockRejectedValue(
      new ApiClientError(422, 'TOO_MANY_CODES', 'Together these devices have 11 codes; a device can hold up to 10.')
    );
    const user = await renderApp();
    await selectDevices(user, ['Desk Lamp', 'Kettle Plug']);
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    const dialog = screen.getByRole('dialog', { name: 'Merge 2 devices' });
    await user.click(within(dialog).getByRole('button', { name: 'Merge' }));
    expect(await within(dialog).findByText(/a device can hold up to 10/)).toBeTruthy();
  });
});

describe('App · Filters sheet (phone width)', () => {
  const openSheet = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    return screen.getByRole('dialog', { name: 'Filters' });
  };

  it('previews the count and changes the list only on Show', async () => {
    const user = await renderApp();
    const sheet = await openSheet(user);

    await user.click(within(sheet).getByRole('button', { name: 'Office 1' }));
    // A draft: the list behind the sheet hasn't changed yet.
    expect(screen.getByText('Kettle Plug')).toBeTruthy();

    await user.click(within(sheet).getByRole('button', { name: 'Show 1 device' }));
    expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull();
    expect(screen.getByText('Desk Lamp')).toBeTruthy();
    expect(screen.queryByText('Kettle Plug')).toBeNull();
    expect(screen.getByRole('button', { name: /Area: Office/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filters (1)' })).toBeTruthy();
  });

  it('drops the draft when closed with Escape, and returns focus to Filters', async () => {
    const user = await renderApp();
    let sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Office 1' }));
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull();
    expect(screen.getByText('Kettle Plug')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filters' }));

    sheet = await openSheet(user);
    expect(within(sheet).getByRole('button', { name: 'Office 1' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps options with no devices behind Show all, and Reset clears the draft', async () => {
    const user = await renderApp();
    const sheet = await openSheet(user);

    // No device is unassigned, so that option waits behind Show all.
    expect(within(sheet).queryByRole('button', { name: /^Unassigned/ })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: /Show all 3 areas/ }));
    expect(within(sheet).getByRole('button', { name: 'Unassigned 0' })).toBeTruthy();

    await user.click(within(sheet).getByRole('button', { name: 'Kitchen 2' }));
    expect(within(sheet).getByRole('button', { name: 'Show 2 devices' })).toBeTruthy();
    await user.click(within(sheet).getByRole('button', { name: 'Reset' }));
    expect(within(sheet).getByRole('button', { name: 'Show 3 devices' })).toBeTruthy();
  });

  it('says so when nothing matches, keeping the search', async () => {
    const user = await renderApp();
    await user.type(screen.getAllByPlaceholderText(/Search devices/)[0]!, 'Lamp');
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Kitchen 2' }));
    expect(within(sheet).getByRole('button', { name: 'No devices match' })).toBeTruthy();
    await user.click(within(sheet).getByRole('button', { name: 'Reset' }));
    // Reset leaves the search alone: only the lamp matches "Lamp".
    expect(within(sheet).getByRole('button', { name: 'Show 1 device' })).toBeTruthy();
  });
});

describe('App · selecting devices', () => {
  const card = (name: string) => screen.getByText(name).closest('[role="button"]') as HTMLElement;

  it('Select starts selecting, with a hint until something is picked; Cancel stops and clears', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.getByText(/Click devices to select them/)).toBeTruthy();

    await user.click(screen.getByText('Desk Lamp'));
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(card('Desk Lamp').getAttribute('aria-pressed')).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('1 selected')).toBeNull();
    expect(card('Desk Lamp').getAttribute('aria-pressed')).toBeNull();
    // Out of selecting, a click opens the device again.
    await user.click(screen.getByText('Desk Lamp'));
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('Ctrl- or Cmd-click starts selecting with that device', async () => {
    const user = await renderApp();
    await user.keyboard('{Control>}');
    await user.click(screen.getByText('Kettle Plug'));
    await user.keyboard('{/Control}');
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(card('Kettle Plug').getAttribute('aria-pressed')).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Meta>}');
    await user.click(screen.getByText('Fridge Sensor'));
    await user.keyboard('{/Meta}');
    expect(screen.getByText('1 selected')).toBeTruthy();
  });

  it('Shift-click selects every device between the last one clicked and this one', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByText('Desk Lamp'));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByText('Fridge Sensor'));
    await user.keyboard('{/Shift}');
    expect(screen.getByText('3 selected')).toBeTruthy();
    // Everything visible is selected, so Select all has nothing left to do.
    expect(screen.queryByRole('button', { name: /Select all/ })).toBeNull();
  });

  it('Escape stops selecting', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByText('Desk Lamp'));
    await user.keyboard('{Escape}');
    expect(screen.queryByText('1 selected')).toBeNull();
    expect(screen.getByRole('button', { name: 'Select' })).toBeTruthy();
  });

  it('a long touch starts selecting, and the tap that ends it does not open the device', async () => {
    await renderApp();
    vi.useFakeTimers();
    try {
      const lamp = card('Desk Lamp');
      fireEvent.pointerDown(lamp, { pointerType: 'touch', clientX: 10, clientY: 10 });
      act(() => vi.advanceTimersByTime(500));
      fireEvent.pointerUp(lamp, { pointerType: 'touch' });
      fireEvent.click(lamp);
    } finally {
      vi.useRealTimers();
    }
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(card('Desk Lamp').getAttribute('aria-pressed')).toBe('true');
  });

  it('a touch that moves is a scroll, not a long-press', async () => {
    await renderApp();
    vi.useFakeTimers();
    try {
      const lamp = card('Desk Lamp');
      fireEvent.pointerDown(lamp, { pointerType: 'touch', clientX: 10, clientY: 10 });
      fireEvent.pointerMove(lamp, { pointerType: 'touch', clientX: 10, clientY: 60 });
      act(() => vi.advanceTimersByTime(600));
    } finally {
      vi.useRealTimers();
    }
    expect(screen.queryByText(/selected/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Select' })).toBeTruthy();
  });
});

describe('App · Settings page', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('opens in place of the devices, with its own address, and Back leaves it', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(window.location.hash).toBe('#settings');
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(screen.queryByText('Desk Lamp')).toBeNull();

    const nav = within(screen.getByRole('navigation', { name: 'Settings sections' }));
    await user.click(nav.getByRole('button', { name: /^Backups/ }));
    expect(window.location.hash).toBe('#settings/backups');

    // The browser's Back button: one step to the list, another to the vault.
    await act(async () => {
      window.history.replaceState(null, '', '/#settings');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    await act(async () => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(await screen.findByText('Desk Lamp')).toBeTruthy();
  });

  it('General › Appearance applies the theme at once and remembers it; the header has no theme button', async () => {
    window.history.replaceState(null, '', '/#settings/general');
    render(<App />);
    const user = userEvent.setup();
    const dark = await screen.findByRole('radio', { name: 'Dark' });
    expect(screen.queryByTitle(/Cycle theme/)).toBeNull();
    await user.click(dark);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('pairbasket-theme')).toBe('dark');

    await user.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('pairbasket-theme')).toBe('light');
  });

  it('a link to #settings/trash opens Trash; Devices goes back to the devices', async () => {
    vi.mocked(api.listTrash).mockResolvedValue([]);
    window.history.replaceState(null, '', '/#settings/trash');
    render(<App />);
    expect(await screen.findByText('Trash is empty.')).toBeTruthy();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Devices' }));
    expect(window.location.hash).toBe('');
    expect(await screen.findByText('Desk Lamp')).toBeTruthy();
  });
});

describe('App · a link to one device', () => {
  const HA_ID = '3f2a9c0d8b7e4f6a9c1d2e3f4a5b6c7d';
  const linked = makeDevice({
    id: 'linked',
    name: 'Pantry Light',
    external: [{ source: 'homeassistant', id: HA_ID }],
  });

  beforeEach(() => {
    vi.mocked(api.listDevices).mockResolvedValue([lamp, plug, linked]);
    return () => window.history.replaceState(null, '', '/');
  });

  it('opens the device linked to a Home Assistant device, and tidies the address', async () => {
    window.history.replaceState(null, '', `/#device/homeassistant/${HA_ID}`);
    render(<App />);
    expect(await screen.findByRole('dialog', { name: /Pantry Light/ })).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('opens a device by PairBasket’s own id, followed while the app is open', async () => {
    await renderApp();
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      window.location.hash = '#device/lamp';
    });
    expect(await screen.findByRole('dialog', { name: /Desk Lamp/ })).toBeTruthy();
  });

  it('says so when no device is linked to it', async () => {
    window.history.replaceState(null, '', '/#device/homeassistant/00000000000000000000000000000000');
    render(<App />);
    expect(await screen.findByText('No device in PairBasket is linked to that Home Assistant device.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('401 sign-out clears an open device dialog so it does not reopen on unlock, and MergeModal closes when selection shrinks', async () => {
    const user = await renderApp();
    await user.click(screen.getByText('Desk Lamp'));
    expect(screen.getByRole('dialog', { name: /Desk Lamp/ })).toBeTruthy();

    const onUnauthorized = vi.mocked(setUnauthorizedHandler).mock.calls.at(-1)?.[0];
    act(() => onUnauthorized!());
    await screen.findByRole('button', { name: /^unlock$/i });

    await user.type(screen.getByLabelText(/API key/i), 'the-key');
    await user.click(screen.getByRole('button', { name: /^unlock$/i }));
    await screen.findByText('Desk Lamp');
    expect(screen.queryByRole('dialog', { name: /Desk Lamp/ })).toBeNull();

    // Open MergeModal with 2 selected devices, then shrink devices via focus refetch so only 1 remains selected.
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByText('Desk Lamp'));
    await user.click(screen.getByText('Kettle Plug'));
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    expect(screen.getByRole('dialog', { name: /Merge 2 devices/ })).toBeTruthy();

    vi.mocked(api.listDevices).mockResolvedValue([lamp]);
    const later = Date.now() + 60_000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: /Merge/ })).toBeNull());
    } finally {
      now.mockRestore();
      focusManager.setFocused(undefined);
    }
    // Escape exits selection mode cleanly now that MergeModal is closed.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Done selecting' })).toBeNull();
  });
});

describe('App · Header notifications and Linked filter', () => {
  const HA_ID = '3f2a9c0d8b7e4f6a9c1d2e3f4a5b6c7d';
  const linkedLamp = makeDevice({
    id: 'linked',
    name: 'Pantry Light',
    areaId: 'area-kitchen',
    external: [{ source: 'homeassistant', id: HA_ID }],
  });

  const openNotifications = async (user: ReturnType<typeof userEvent.setup>) => {
    const bell = await screen.findByRole('button', { name: /^Notifications/ });
    await user.click(bell);
    return screen.getByRole('dialog', { name: 'Notifications' });
  };

  it('hides the notifications bell when no integration is connected', async () => {
    await renderApp();
    expect(screen.queryByRole('button', { name: /^Notifications/ })).toBeNull();
  });

  it('shows Home Assistant in the notifications popover, navigates to sync, and supports Linked filter', async () => {
    vi.mocked(api.listDevices).mockResolvedValue([linkedLamp, plug]);
    vi.mocked(api.getSettings).mockResolvedValue({
      authMode: 'none',
      hasApiKey: false,
      autoJsonMirror: true,
      mirrorLastSyncedAt: null,
      mirrorExists: false,
      dclLookupEnabled: false,
      autoBackupCron: '0 3 * * *',
      autoBackupRetention: 14,
      frameAncestors: [],
      homeAssistant: { url: 'http://ha.local:8123', hasToken: true, ignored: [] },
      zwaveJsServer: { url: null },
    });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: 'http://ha.local:8123',
      version: '2026.12.1',
      devices: [
        {
          id: HA_ID,
          name: 'Pantry Light',
          manufacturer: null,
          model: null,
          serialNumber: null,
          area: 'Kitchen',
          integration: 'matter',
        },
        {
          id: 'b'.repeat(32),
          name: 'Kettle Plug',
          manufacturer: null,
          model: null,
          serialNumber: null,
          area: 'Kitchen',
          integration: 'matter',
        },
      ],
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('Pantry Light');
    const menu = await openNotifications(user);
    expect(within(menu).getByText('Home Assistant')).toBeTruthy();
    expect(await within(menu).findByText(/1 of 2 devices linked · 1 suggested/)).toBeTruthy();

    // Escape closes the popover cleanly.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull();

    // Filtering by Linked narrows devices cleanly.
    await user.click(screen.getByRole('button', { name: 'Linked' }));
    await user.click(screen.getByRole('button', { name: /^Home Assistant/ }));
    expect(screen.getByText('Pantry Light')).toBeTruthy();
    expect(screen.queryByText('Kettle Plug')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.getByText('Kettle Plug')).toBeTruthy();

    // Clicking Match & sync opens Home Assistant sync directly and closes the popover.
    const menu2 = await openNotifications(user);
    await user.click(within(menu2).getByRole('button', { name: 'Match & sync' }));
    expect(await screen.findByRole('heading', { name: 'Match & sync with Home Assistant' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull();
    window.history.replaceState(null, '', '/');
  });

  it('hides the notifications bell when all Home Assistant devices are linked and nothing needs attention', async () => {
    const HA_ID = 'a'.repeat(32);
    const linked = makeDevice({
      id: 'd1',
      name: 'Pantry Light',
      areaId: 'area-kitchen',
      external: [{ source: 'homeassistant', id: HA_ID }],
    });
    vi.mocked(api.listDevices).mockResolvedValue([linked]);
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      homeAssistant: { url: 'http://ha.local:8123', hasToken: true, ignored: [] },
    });
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: 'http://ha.local:8123',
      version: '2026.12.1',
      devices: [
        {
          id: HA_ID,
          name: 'Pantry Light',
          manufacturer: null,
          model: null,
          serialNumber: null,
          area: 'Kitchen',
          integration: 'matter',
        },
      ],
    });
    render(<App />);
    await screen.findByText('Pantry Light');
    await waitFor(() => expect(api.listHomeAssistantDevices).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /^Notifications/ })).toBeNull();
  });

  it('shows new Z-Wave JS UI SmartStart entries, and Import reads the list straight into the preview', async () => {
    const ZWJS = 'ws://192.168.1.10:3000';
    const entries = [{ dsk: '18234-50219-33781-04456-29903-61127-08845-52390', name: 'Front door lock' }];
    vi.mocked(api.getSettings).mockResolvedValue({
      authMode: 'none',
      hasApiKey: false,
      autoJsonMirror: true,
      mirrorLastSyncedAt: null,
      mirrorExists: false,
      dclLookupEnabled: false,
      autoBackupCron: '0 3 * * *',
      autoBackupRetention: 14,
      frameAncestors: [],
      homeAssistant: { url: null, hasToken: false, ignored: [] },
      zwaveJsServer: { url: ZWJS },
    });
    vi.mocked(api.getZWaveJsServerSummary).mockResolvedValue({
      connected: true,
      newEntries: 2,
      fetchedAt: '2026-12-07T12:00:00.000Z',
      problem: null,
    });
    vi.mocked(api.readZWaveJsServerEntries).mockResolvedValue({
      url: ZWJS,
      serverVersion: '3.13.0',
      driverVersion: '15.34.0',
      entries,
    });
    vi.mocked(api.importZWaveJsUi).mockResolvedValue({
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
          name: 'Front door lock',
          location: null,
          manufacturer: null,
          model: null,
          pin: '18234',
          outcome: 'new',
        },
      ],
    });

    const user = userEvent.setup();
    render(<App />);
    const menu = await openNotifications(user);
    expect(await within(menu).findByText('2 new SmartStart entries')).toBeTruthy();
    expect(within(menu).getByText('Z-Wave JS UI')).toBeTruthy();

    const historyBefore = window.history.length;
    await user.click(within(menu).getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Front door lock')).toBeTruthy();
    expect(api.readZWaveJsServerEntries).toHaveBeenCalledTimes(1);
    expect(api.readZWaveJsServerEntries).toHaveBeenCalledWith({});
    // The address stops asking for a read via replaceState, so Back returns straight to the dashboard.
    expect(window.location.hash).toBe('#settings/integrations/zwave-js-ui');
    expect(window.history.length).toBe(historyBefore + 1);
    window.history.replaceState(null, '', '/');
  });

  it.each([
    ['nothing new', 0],
    ['no count, and nothing wrong', null],
  ])('shows no Z-Wave JS UI notification when there’s %s', async (_case, newEntries) => {
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      zwaveJsServer: { url: 'ws://192.168.1.10:3000' },
    });
    vi.mocked(api.getZWaveJsServerSummary).mockResolvedValue({
      connected: true,
      newEntries,
      fetchedAt: null,
      problem: null,
    });
    render(<App />);
    await waitFor(() => expect(api.getZWaveJsServerSummary).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /^Notifications/ })).toBeNull();
  });

  it('shows the Z-Wave JS UI notification when the WS Server can’t be reached, and Check reads the list again', async () => {
    vi.mocked(api.getSettings).mockResolvedValue({
      ...(await (await import('./apiMock.js')).reads().getSettings()),
      zwaveJsServer: { url: 'ws://192.168.1.10:3000' },
    });
    vi.mocked(api.getZWaveJsServerSummary).mockResolvedValue({
      connected: true,
      newEntries: 1,
      fetchedAt: '2026-12-07T12:00:00.000Z',
      problem: { code: 'ZWJS_UNREACHABLE', message: 'Couldn’t reach a Z-Wave JS server at ws://192.168.1.10:3000.' },
    });
    vi.mocked(api.readZWaveJsServerEntries).mockRejectedValue(
      new ApiClientError(502, 'ZWJS_UNREACHABLE', 'Couldn’t reach a Z-Wave JS server at ws://192.168.1.10:3000.')
    );

    const user = userEvent.setup();
    render(<App />);
    const menu = await openNotifications(user);
    expect(await within(menu).findByText('Can’t reach the WS Server')).toBeTruthy();
    expect(within(menu).getByText('1 new SmartStart entry')).toBeTruthy();

    await user.click(within(menu).getByRole('button', { name: 'Check' }));
    expect(await screen.findByText(/Turn on the WS Server in Z-Wave JS UI/)).toBeTruthy();
    expect(api.readZWaveJsServerEntries).toHaveBeenCalledWith({});
    window.history.replaceState(null, '', '/');
  });
});
