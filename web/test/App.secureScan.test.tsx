import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CATEGORIES, ROOMS, makeDevice, makeMeta } from './fixtures.js';

vi.mock('../src/lib/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api.js')>();
  return {
    ...actual,
    api: {
      getMeta: vi.fn(),
      listDevices: vi.fn(),
      listRooms: vi.fn(),
      listCategories: vi.fn(),
      listTags: vi.fn(),
    },
  };
});
vi.mock('../src/lib/secureScan.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/secureScan.js')>();
  return { ...actual, navigateTo: vi.fn(), probeHttpsTrusted: vi.fn(), isTouchDevice: vi.fn() };
});
vi.mock('../src/components/QrDisplay.js', () => ({ QrDisplay: () => null }));
vi.mock('../src/lib/qrScanner.js', () => ({
  decodeQrFromFile: vi.fn(),
  decodeQrFromImageData: vi.fn(),
  resizeImageForUpload: vi.fn(),
}));
vi.mock('../src/lib/labelCard.js', () => ({}));

import { App } from '../src/App.js';
import { api } from '../src/lib/api.js';
import { isTouchDevice, navigateTo, probeHttpsTrusted } from '../src/lib/secureScan.js';

function setSecureContext(value: boolean) {
  Object.defineProperty(window, 'isSecureContext', { value, configurable: true });
}

beforeEach(() => {
  vi.mocked(api.getMeta).mockResolvedValue(makeMeta({ httpsEnabled: true, publicHttpsPort: 8443 }));
  vi.mocked(api.listDevices).mockResolvedValue([makeDevice({ id: 'lamp', name: 'Desk Lamp' })]);
  vi.mocked(api.listRooms).mockResolvedValue(ROOMS);
  vi.mocked(api.listCategories).mockResolvedValue(CATEGORIES);
  vi.mocked(api.listTags).mockResolvedValue([]);
  vi.mocked(isTouchDevice).mockReturnValue(true);
  vi.mocked(probeHttpsTrusted).mockResolvedValue(false);
  setSecureContext(false);
  window.history.replaceState(null, '', '/');
});

async function renderApp() {
  render(<App />);
  await screen.findByText('Desk Lamp');
  return userEvent.setup();
}

const addButton = () => screen.getByRole('button', { name: 'Add' });
const scanner = () => screen.queryByRole('dialog', { name: 'Add a device' });

describe('App · getting to the live camera', () => {
  it('a phone that already trusts the HTTPS port goes straight to the HTTPS scanner', async () => {
    vi.mocked(probeHttpsTrusted).mockResolvedValue(true);
    const user = await renderApp();
    await waitFor(() => expect(probeHttpsTrusted).toHaveBeenCalledWith(8443));

    await user.click(addButton());

    expect(navigateTo).toHaveBeenCalledWith('https://localhost:8443/?scan=camera');
    expect(scanner()).toBeNull();
  });

  it('a phone that does not trust it yet gets the scanner, offering photo first and then HTTPS', async () => {
    const user = await renderApp();
    await waitFor(() => expect(probeHttpsTrusted).toHaveBeenCalled());
    await user.click(addButton());

    expect(navigateTo).not.toHaveBeenCalled();
    expect(scanner()).toBeTruthy();
    const photo = screen.getByText('Take photo');
    const https = screen.getByRole('link', { name: /Use live camera \(HTTPS\)/ });
    expect(https.getAttribute('href')).toBe('https://localhost:8443/?scan=camera');
    // Photo is offered first: it works right here, without any certificate step.
    expect(photo.compareDocumentPosition(https) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('desktops are never redirected or probed', async () => {
    vi.mocked(isTouchDevice).mockReturnValue(false);
    const user = await renderApp();
    await user.click(addButton());

    expect(probeHttpsTrusted).not.toHaveBeenCalled();
    expect(navigateTo).not.toHaveBeenCalled();
    expect(scanner()).toBeTruthy();
  });

  it('nothing is probed when the page is already HTTPS', async () => {
    setSecureContext(true);
    await renderApp();
    expect(probeHttpsTrusted).not.toHaveBeenCalled();
  });

  it('arriving with ?scan=camera opens the scanner and tidies the address', async () => {
    setSecureContext(true);
    window.history.replaceState(null, '', '/?scan=camera');
    await renderApp();

    expect(scanner()).toBeTruthy();
    expect(window.location.search).toBe('');
  });
});

describe('App · live camera when adding a code to a saved device', () => {
  const addCodeDialog = () => screen.queryByRole('dialog', { name: 'Add another code' });
  const openLamp = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getAllByRole('button').find((b) => b.textContent?.includes('Desk Lamp'))!);

  it('Re-pair offers the switch, and the link brings you back to this device', async () => {
    const user = await renderApp();
    await openLamp(user);
    await user.click(screen.getByRole('button', { name: 'Add another code' }));

    const link = within(addCodeDialog()!).getByRole('link', { name: /Use live camera \(HTTPS\)/ });
    expect(link.getAttribute('href')).toBe('https://localhost:8443/?scan=camera&device=lamp&from=repair');
  });

  it('Edit offers the switch too, and warns that unsaved changes are lost', async () => {
    const user = await renderApp();
    await openLamp(user);
    await user.click(screen.getByRole('button', { name: /Edit Details/ }));
    await user.click(screen.getByRole('button', { name: 'Add another code' }));

    const dialog = addCodeDialog()!;
    expect(within(dialog).getByRole('link', { name: /Use live camera/ }).getAttribute('href')).toBe(
      'https://localhost:8443/?scan=camera&device=lamp&from=edit'
    );
    expect(within(dialog).getByText(/changes here that you haven't saved are lost/)).toBeTruthy();
  });

  it('arriving from Re-pair reopens the device with Add a code showing', async () => {
    setSecureContext(true);
    window.history.replaceState(null, '', '/?scan=camera&device=lamp&from=repair');
    await renderApp();

    expect(await screen.findByRole('dialog', { name: 'Add another code' })).toBeTruthy();
    expect(screen.getByText('For Desk Lamp')).toBeTruthy();
    expect(scanner()).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('arriving from Edit reopens Edit with Add a code showing', async () => {
    setSecureContext(true);
    window.history.replaceState(null, '', '/?scan=camera&device=lamp&from=edit');
    await renderApp();

    expect(await screen.findByText('For Desk Lamp · saved when you press Save')).toBeTruthy();
    expect(screen.getByText('Edit Device')).toBeTruthy();
  });

  it('a device that is gone gets a message instead of an empty dialog', async () => {
    setSecureContext(true);
    window.history.replaceState(null, '', '/?scan=camera&device=nope&from=repair');
    await renderApp();

    expect(await screen.findByText('That device is no longer in your vault.')).toBeTruthy();
    expect(addCodeDialog()).toBeNull();
  });
});
