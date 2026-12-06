import type { Device, ParseResponse } from '@pairbasket/shared';
import { screen, within } from '@testing-library/react';
import { render, shownText } from './queries.js';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CATEGORIES, AREAS, homekitCode, makeDevice, matterCode } from './fixtures.js';

vi.mock('../src/lib/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api.js')>();
  return {
    ...actual,
    api: {
      ...(await import('./apiMock.js')).reads(),
      parsePayload: vi.fn(),
      createDevice: vi.fn(),
      updateDevice: vi.fn(),
      addCode: vi.fn(),
      uploadDeviceImage: vi.fn(),
      createArea: vi.fn(),
      createCategory: vi.fn(),
      listHomeAssistantDevices: vi.fn(),
    },
  };
});
vi.mock('../src/lib/qrScanner.js', () => ({
  decodeQrFromFile: vi.fn(),
  decodeQrFromImageData: vi.fn(),
  resizeImageForUpload: vi.fn(),
}));
vi.mock('../src/components/QrDisplay.js', () => ({ QrDisplay: () => null }));
vi.mock('../src/lib/labelCard.js', () => ({
  downloadLabelPng: vi.fn(),
  downloadLabelSvg: vi.fn(),
  downloadQrPng: vi.fn(),
}));

vi.mock('../src/lib/secureScan.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/secureScan.js')>();
  return { ...actual, navigateTo: vi.fn() };
});

import { AddScanModal } from '../src/components/AddScanModal.js';
import { DeviceCard } from '../src/components/DeviceCard.js';
import { EditDeviceModal } from '../src/components/EditDeviceModal.js';
import { RepairModal } from '../src/components/RepairModal.js';
import { ApiClientError } from '@pairbasket/shared';
import { api } from '../src/lib/api.js';
import { navigateTo } from '../src/lib/secureScan.js';

/** The vault's areas and categories, as the dialogs read them. */
const LISTS = { areas: AREAS, categories: CATEGORIES };

const MATTER = '3497-011-2332';
const HOMEKIT = '482-91-357';
const DSK = '18234-50219-33781-04456-29903-61127-08845-52390';

/** A /parse answer for any protocol. */
function parsed(
  protocol: 'matter' | 'homekit' | 'zwave',
  manualCode: string,
  extra: Partial<ParseResponse> = {}
): ParseResponse {
  const decoded =
    protocol === 'matter'
      ? { kind: 'manual', shortDiscriminator: 15, passcode: 20202021, payloadCount: 1 }
      : protocol === 'homekit'
        ? { kind: 'manual', setupCode: manualCode }
        : { kind: 'manual', dsk: manualCode, pin: manualCode.slice(0, 5) };
  return {
    inputType: 'manual',
    code: { protocol, qrPayload: null, manualCode, decoded },
    allPayloads: [],
    dcl: null,
    duplicateDeviceId: null,
    duplicateBlocking: false,
    ...extra,
  } as ParseResponse;
}

/** Answers /parse by guessing the protocol from the digits, as the server does. */
function parseLikeServer() {
  vi.mocked(api.parsePayload).mockImplementation(async (payload: string, protocol?: string) => {
    const digits = payload.replace(/\D/g, '');
    const p = protocol ?? (digits.length === 8 ? 'homekit' : digits.length === 40 ? 'zwave' : 'matter');
    if (p === 'homekit') return parsed('homekit', HOMEKIT);
    if (p === 'zwave') return parsed('zwave', DSK);
    return parsed('matter', MATTER);
  });
}

async function typeCode(user: ReturnType<typeof userEvent.setup>, code: string) {
  const input = screen.getAllByLabelText('Pairing code').at(-1)!;
  await user.clear(input);
  await user.click(input);
  await user.paste(code);
}

beforeEach(() => {
  parseLikeServer();
});

describe('Typed codes: the protocol choice', () => {
  function renderAdd() {
    render(<AddScanModal onClose={vi.fn()} />, { lists: LISTS });
    return userEvent.setup();
  }

  it('stays quiet while a code is half typed, then says what is wrong after a pause', async () => {
    const user = renderAdd();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '3497');
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByText(/Matter codes are 11 or 21 digits/)).toBeNull();
    expect(await screen.findByText(/Matter codes are 11 or 21 digits/, {}, { timeout: 2000 })).toBeTruthy();
  });

  it('reads 8 digits as HomeKit without asking, and offers "Not HomeKit?"', async () => {
    const user = renderAdd();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '48291357');

    expect(await screen.findByText('Valid HomeKit setup code')).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('button', { name: 'Not HomeKit?' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(api.parsePayload).toHaveBeenCalledWith('48291357', 'homekit');
    expect(await screen.findByText('HomeKit · setup code')).toBeTruthy();
  });

  it('"Not HomeKit?" opens the choice, and picking another protocol re-checks at once', async () => {
    const user = renderAdd();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '48291357');
    await user.click(await screen.findByRole('button', { name: 'Not HomeKit?' }));

    const group = screen.getByRole('radiogroup', { name: 'This code is for' });
    expect(within(group).getByRole('radio', { name: 'HomeKit' }).getAttribute('aria-checked')).toBe('true');
    await user.click(within(group).getByRole('radio', { name: 'Z-Wave' }));
    expect(screen.getByText(/A Z-Wave DSK is 40 digits/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', true);
  });

  it('explains a bare Z-Wave PIN without being asked', async () => {
    const user = renderAdd();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '18234');
    expect(await screen.findByText(/looks like the 5-digit PIN/, {}, { timeout: 2000 })).toBeTruthy();
  });

  it('hides the choice for a QR payload, which names its own protocol', async () => {
    const user = renderAdd();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, 'MT:Y.K9042C00KA0648G00');
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});

describe('Add: a second code on the same device', () => {
  it('adds a HomeKit code under the Matter one and saves both', async () => {
    vi.mocked(api.createDevice).mockResolvedValue(makeDevice());
    const onClose = vi.fn();
    render(<AddScanModal onClose={onClose} />, { lists: LISTS });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '34970112332');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Matter · manual code')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add another code' }));
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '48291357');
    await user.click(screen.getByRole('button', { name: 'Add to this device' }));

    expect(await screen.findByText('HomeKit · setup code')).toBeTruthy();
    expect(screen.getByText('2 codes')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.createDevice).toHaveBeenCalledWith(
      expect.objectContaining({
        codes: [
          { payload: MATTER, protocol: 'matter' },
          { payload: HOMEKIT, protocol: 'homekit' },
        ],
      })
    );
  });

  it('refuses a second code already saved, and the same code twice', async () => {
    render(<AddScanModal onClose={vi.fn()} />, { lists: LISTS });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '34970112332');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Matter · manual code');

    await user.click(screen.getByRole('button', { name: 'Add another code' }));
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '34970112332');
    await user.click(screen.getByRole('button', { name: 'Add to this device' }));
    expect(await screen.findByText('That code is already on this device.')).toBeTruthy();

    vi.mocked(api.parsePayload).mockResolvedValue(
      parsed('homekit', HOMEKIT, { duplicateDeviceId: 'other', duplicateBlocking: true })
    );
    await typeCode(user, '48291357');
    await user.click(screen.getByRole('button', { name: 'Add to this device' }));
    expect(await screen.findByText(/already saved, so it can't be added again/)).toBeTruthy();
    expect(screen.queryByText('HomeKit · setup code')).toBeNull();
  });

  it('a repeated HomeKit setup code is only a warning', async () => {
    vi.mocked(api.parsePayload).mockResolvedValue(
      parsed('homekit', HOMEKIT, { duplicateDeviceId: 'other', duplicateBlocking: false })
    );
    render(<AddScanModal onClose={vi.fn()} />, { lists: LISTS });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '48291357');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Another device has the same setup code')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
  });
});

describe('Another code uses the full-size scanner, not an inline panel', () => {
  it('Add: the details give way to the scanner, and Back returns with what was typed', async () => {
    render(<AddScanModal onClose={vi.fn()} />, { lists: LISTS });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '34970112332');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText('Name'), 'Eve Energy');

    await user.click(screen.getByRole('button', { name: 'Add another code' }));
    expect(screen.getByRole('heading', { name: 'Add another code' })).toBeTruthy();
    expect(screen.getByText('For Eve Energy')).toBeTruthy();
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Camera', 'Photo', 'Type code']);
    // A second code is for this device only: no "Scan several devices" here.
    expect(screen.queryByRole('switch')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Back to details' }));
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Eve Energy');
    expect(screen.getByText('Step 2 of 2 · Details')).toBeTruthy();
  });

  it('Edit: Add another code opens the Add dialog for this device; closing it leaves the form as it was', async () => {
    render(
      <EditDeviceModal
        device={makeDevice({ name: 'Eve Energy', codes: [matterCode(MATTER)] })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
      { lists: LISTS }
    );
    const user = userEvent.setup();
    const nameInput = screen.getByDisplayValue('Eve Energy');
    await user.clear(nameInput);
    await user.type(nameInput, 'Office plug');

    await user.click(screen.getByRole('button', { name: 'Add another code' }));
    const dialog = screen.getByRole('dialog', { name: 'Add another code' });
    expect(within(dialog).getByText('For Eve Energy · saved when you press Save')).toBeTruthy();
    expect(
      within(dialog)
        .getAllByRole('tab')
        .map((t) => t.textContent)
    ).toEqual(['Camera', 'Photo', 'Type code']);
    // Adding to a device: no "Scan several devices", no details step.
    expect(within(dialog).queryByRole('switch')).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Add another code' })).toBeNull();
    expect(screen.getByDisplayValue('Office plug')).toBeTruthy();
  });

  it('Edit: a code already on the device is refused inside the Add dialog, which stays open', async () => {
    render(
      <EditDeviceModal device={makeDevice({ codes: [homekitCode(HOMEKIT)] })} onClose={vi.fn()} onSaved={vi.fn()} />,
      { lists: LISTS }
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add another code' }));
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '48291357');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    const dialog = await screen.findByRole('dialog', { name: 'Add another code' });
    await within(dialog).findByText('That code is already on this device.');
    expect(within(dialog).getByText('That code is already on this device.')).toBeTruthy();
    expect(screen.queryByText('NEW', { selector: 'form *' })).toBeNull();
  });
});

describe('Edit: pairing codes', () => {
  function renderEdit(device: Device) {
    const onSaved = vi.fn();
    render(<EditDeviceModal device={device} onClose={vi.fn()} onSaved={onSaved} />, { lists: LISTS });
    return { user: userEvent.setup(), onSaved };
  }

  const HA_ID = '3f2a9c0d8b7e4f6a9c1d2e3f4a5b6c7d';

  it('shows an id from an import, and forgets it on Save', async () => {
    vi.mocked(api.updateDevice).mockResolvedValue(makeDevice());
    const { user } = renderEdit(
      makeDevice({ id: 'hall', external: [{ source: 'my-sheet', id: 'hall-light' }], codes: [matterCode(MATTER)] })
    );
    expect(screen.getByText('hall-light')).toBeTruthy();
    expect(screen.getByText('my-sheet')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Forget' }));
    expect(screen.getByText(/is forgotten when you press Save/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(api.updateDevice).toHaveBeenCalledWith(
      'hall',
      expect.objectContaining({ external: [{ source: 'my-sheet', id: null }] })
    );
  });

  it('shows every system’s id, and links Home Assistant without touching the others', async () => {
    vi.mocked(api.updateDevice).mockResolvedValue(makeDevice());
    const { user } = renderEdit(
      makeDevice({
        id: 'hall',
        external: [
          { source: 'hubitat', id: '42' },
          { source: 'my-sheet', id: 'hall-light' },
        ],
        codes: [matterCode(MATTER)],
      })
    );
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('hall-light')).toBeTruthy();
    expect(screen.getByText(/Not linked to Home Assistant/)).toBeTruthy();

    await user.click(screen.getAllByRole('button', { name: 'Forget' })[0]!);
    await user.click(screen.getByRole('button', { name: 'Link to Home Assistant' }));
    await user.type(screen.getByLabelText('Linked to'), HA_ID);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(api.updateDevice).toHaveBeenCalledWith(
      'hall',
      expect.objectContaining({
        external: [
          { source: 'hubitat', id: null },
          { source: 'homeassistant', id: HA_ID },
        ],
      })
    );
  });

  it('links a device to Home Assistant from its page’s address', async () => {
    vi.mocked(api.updateDevice).mockResolvedValue(makeDevice());
    const { user } = renderEdit(makeDevice({ id: 'eve', codes: [matterCode(MATTER)] }));
    expect(screen.getByText(/Not linked/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Link to Home Assistant' }));
    const field = screen.getByLabelText('Linked to');
    await user.type(field, 'light.pantry');
    expect(screen.getByText('That isn’t a Home Assistant device’s address or id.')).toBeTruthy();
    // Save says why, and sends nothing.
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(api.updateDevice).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, `http://homeassistant.local:8123/config/devices/device/${HA_ID}`);
    expect(screen.getByText(`Linked to Home Assistant device ${HA_ID} when you press Save.`)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(api.updateDevice).toHaveBeenCalledWith(
      'eve',
      expect.objectContaining({ external: [{ source: 'homeassistant', id: HA_ID }] })
    );
  });

  it('picks the Home Assistant device from a list once connected, likeliest first', async () => {
    vi.mocked(api.updateDevice).mockResolvedValue(makeDevice());
    const other = 'b'.repeat(32);
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: 'http://ha.local:8123',
      version: '2026.12.1',
      devices: [
        {
          id: other,
          name: 'Bridge',
          manufacturer: 'Signify',
          model: null,
          serialNumber: null,
          area: null,
          integration: 'matter',
        },
        {
          id: HA_ID,
          name: 'Eve Energy',
          manufacturer: 'Eve',
          model: null,
          serialNumber: null,
          area: null,
          integration: 'matter',
        },
      ],
    });
    render(
      <EditDeviceModal
        device={makeDevice({ id: 'eve', name: 'Eve Energy', codes: [matterCode(MATTER)] })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
      {
        lists: {
          ...LISTS,
          devices: [makeDevice({ id: 'hub', name: 'Hub', external: [{ source: 'homeassistant', id: other }] })],
          settings: {
            ...(await api.getSettings()),
            homeAssistant: { url: 'http://ha.local:8123', hasToken: true, ignored: [] },
          },
        },
      }
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Link to Home Assistant' }));
    // Connected: opens FindPicker directly (no competing paste box), likeliest first; taken ones greyed out.
    const picker = await screen.findByRole('dialog', { name: 'Choose its Home Assistant device' });
    await user.click(within(picker).getByRole('checkbox', { name: 'Hide linked' }));
    const options = within(within(picker).getByRole('listbox')).getAllByRole('option');
    expect(options.map(shownText)).toEqual(['Eve EnergyEve · Matter', 'BridgeLinked to HubSignify · Matter']);
    expect(options[1]!.getAttribute('aria-disabled')).toBe('true');
    await user.click(options[0]!);
    expect(screen.getByText('Eve Energy')).toBeTruthy();
    expect(screen.getByText(`Linked to Home Assistant device ${HA_ID} when you press Save.`)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(api.updateDevice).toHaveBeenCalledWith(
      'eve',
      expect.objectContaining({ external: [{ source: 'homeassistant', id: HA_ID }] })
    );
  });

  it('switches from the picker to paste mode and co-locates Fill blanks inside Linked to', async () => {
    vi.mocked(api.listHomeAssistantDevices).mockResolvedValue({
      url: 'http://ha.local:8123',
      version: '2026.12.1',
      devices: [
        {
          id: HA_ID,
          name: 'Pantry plug',
          manufacturer: 'Eve',
          model: 'Energy',
          serialNumber: 'SN-99',
          area: null,
          integration: 'matter',
        },
      ],
    });
    render(
      <EditDeviceModal
        device={makeDevice({
          id: 'eve',
          name: 'Pantry plug',
          manufacturer: null,
          model: null,
          serialNumber: null,
          external: [{ source: 'homeassistant', id: HA_ID }],
          codes: [matterCode(MATTER)],
        })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
      {
        lists: {
          ...LISTS,
          settings: {
            ...(await api.getSettings()),
            homeAssistant: { url: 'http://ha.local:8123', hasToken: true, ignored: [] },
          },
          homeAssistantDevices: {
            url: 'http://ha.local:8123',
            version: '2026.12.1',
            devices: [
              {
                id: HA_ID,
                name: 'Pantry plug',
                manufacturer: 'Eve',
                model: 'Energy',
                serialNumber: 'SN-99',
                area: null,
                integration: 'matter',
              },
            ],
          },
        },
      }
    );
    const user = userEvent.setup();
    // Shows HA device name and co-located Fill blanks strip inside Linked to.
    expect(screen.getByText('Pantry plug')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Fill 3 blanks' }));
    expect(screen.getByDisplayValue('Eve')).toBeTruthy();
    expect(screen.getByDisplayValue('Energy')).toBeTruthy();
    expect(screen.getByDisplayValue('SN-99')).toBeTruthy();

    // Change opens FindPicker, and Paste device URL or ID instead switches cleanly to the text field.
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose its Home Assistant device' });
    await user.click(within(picker).getByRole('button', { name: 'Paste device URL or ID instead' }));
    expect(screen.queryByRole('dialog', { name: 'Choose its Home Assistant device' })).toBeNull();
    expect(screen.getByLabelText('Linked to')).toBeTruthy();
  });

  it('resets HomeAssistantFillAction state when switching to another Home Assistant device', async () => {
    const HA_A = 'a'.repeat(32);
    const HA_B = 'b'.repeat(32);
    render(
      <EditDeviceModal
        device={makeDevice({
          id: 'eve',
          codes: [matterCode(MATTER)],
          external: [{ source: 'homeassistant', id: HA_A }],
        })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
      {
        lists: {
          ...LISTS,
          settings: {
            ...(await api.getSettings()),
            homeAssistant: { url: 'http://ha.local:8123', hasToken: true, ignored: [] },
          },
          homeAssistantDevices: {
            url: 'http://ha.local:8123',
            version: '2026.12.1',
            devices: [
              {
                id: HA_A,
                name: 'Device A',
                manufacturer: 'Eve',
                model: null,
                serialNumber: null,
                area: null,
                integration: 'matter',
              },
              {
                id: HA_B,
                name: 'Device B',
                manufacturer: 'Aqara',
                model: 'P2',
                serialNumber: 'SN-B',
                area: null,
                integration: 'matter',
              },
            ],
          },
        },
      }
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Fill 1 blank' }));
    expect(screen.getByText(/Filled 1 field: saved when you press Save/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Change' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose its Home Assistant device' });
    await user.click(within(picker).getByRole('option', { name: /Device B/ }));
    expect(screen.queryByText(/Filled 1 field/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Fill 2 blanks' })).toBeTruthy();
  });

  it('names the device already linked to that Home Assistant device', async () => {
    vi.mocked(api.updateDevice).mockRejectedValue(
      new ApiClientError(409, 'EXTERNAL_ID_TAKEN', 'Another device is already linked to that.', {
        existingDeviceId: 'desk',
      })
    );
    render(
      <EditDeviceModal
        device={makeDevice({ id: 'eve', codes: [matterCode(MATTER)] })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
      { lists: { ...LISTS, devices: [makeDevice({ id: 'desk', name: 'Desk lamp' })] } }
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Link to Home Assistant' }));
    await user.type(screen.getByLabelText('Linked to'), HA_ID);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Desk lamp is already linked to that Home Assistant device.')).toBeTruthy();
  });

  it('shows a Home Assistant link, and sends nothing about it when it isn’t changed', async () => {
    vi.mocked(api.updateDevice).mockResolvedValue(makeDevice());
    const { user } = renderEdit(
      makeDevice({ id: 'eve', external: [{ source: 'homeassistant', id: HA_ID }], codes: [matterCode(MATTER)] })
    );
    expect(screen.getByText(/Home Assistant device/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(vi.mocked(api.updateDevice).mock.lastCall![1]).not.toHaveProperty('external');
  });

  it("a device's only code can't be removed", () => {
    renderEdit(makeDevice({ codes: [matterCode(MATTER)] }));
    expect(screen.getByText("Only code: can't be removed")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('adds a code as NEW and saves it with the rest of the form', async () => {
    vi.mocked(api.updateDevice).mockResolvedValue(makeDevice());
    const device = makeDevice({ id: 'eve', codes: [matterCode(MATTER, 'c-matter')] });
    const { user, onSaved } = renderEdit(device);

    await user.click(screen.getByRole('button', { name: 'Add another code' }));
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '48291357');
    // Edit saves nothing until Save, so Continue adds the code with no review step.
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.queryByRole('button', { name: 'Add to this device' })).toBeNull();

    // The Add dialog closes; the code waits in the form, marked NEW.
    expect(screen.queryByRole('dialog', { name: 'Add another code' })).toBeNull();
    expect(await screen.findByText('NEW')).toBeTruthy();
    expect(screen.getByText('2 codes · 1 unsaved')).toBeTruthy();
    expect(api.updateDevice).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(api.updateDevice).toHaveBeenCalledWith(
      'eve',
      expect.objectContaining({ codes: [{ id: 'c-matter' }, { payload: HOMEKIT, protocol: 'homekit' }] })
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it('removing a saved code sends the set without it; an untouched set sends no codes', async () => {
    vi.mocked(api.updateDevice).mockResolvedValue(makeDevice());
    const device = makeDevice({
      id: 'eve',
      codes: [matterCode(MATTER, 'c-matter'), homekitCode(HOMEKIT, null, 'c-hk')],
    });
    const { user } = renderEdit(device);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(vi.mocked(api.updateDevice).mock.calls[0]![1]).not.toHaveProperty('codes');

    const homekitTile = screen.getByText('HomeKit · setup code').closest<HTMLElement>('.rounded-xl')!;
    await user.click(within(homekitTile).getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(vi.mocked(api.updateDevice).mock.calls[1]![1]).toMatchObject({ codes: [{ id: 'c-matter' }] });
  });
});

describe('Re-pair with several codes', () => {
  const zwave = {
    id: 'c-zw',
    protocol: 'zwave',
    qrPayload: null,
    manualCode: DSK,
    decoded: { kind: 'manual', dsk: DSK, pin: '18234' },
    createdAt: '2026-11-01T00:00:00.000Z',
  } as const;

  function renderRepair(device: Device) {
    render(<RepairModal device={device} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} />);
    return { user: userEvent.setup() };
  }

  it('shows one tab per code and switches between them', async () => {
    const { user } = renderRepair(makeDevice({ codes: [matterCode(MATTER), homekitCode(HOMEKIT)] }));
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['Matter', 'HomeKit']);
    // A code without a QR: its label, and only Copy code (there's no QR text to copy).
    expect(within(screen.getByTestId('code-label')).getByText(MATTER)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy QR text' })).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'HomeKit' }));
    // HomeKit's label: the digits in two rows of four, as the sticker prints them.
    const label = screen.getByLabelText('HomeKit setup code 482-91-357');
    expect(label.textContent).toBe('48291357');
    expect(screen.getByText(/No QR code saved\. In the Home app/)).toBeTruthy();
  });

  it('keeps decoded fields under a collapsed "Technical details", spelled out and explained', async () => {
    const matter = {
      ...matterCode(MATTER),
      decoded: {
        kind: 'qr',
        vendorId: 65521,
        productId: 32768,
        discriminator: 3840,
        shortDiscriminator: 15,
        passcode: 20202021,
        payloadCount: 1,
      },
    } as Device['codes'][number];
    const { user } = renderRepair(makeDevice({ codes: [matter], serialNumber: 'SN123' }));
    const details = screen.getByText('Technical details').closest('details')!;
    expect(details.open).toBe(false);
    expect(screen.queryByText(/^VID:/)).toBeNull();

    await user.click(screen.getByText('Technical details'));
    expect(details.open).toBe(true);
    const terms = within(details)
      .getAllByRole('term')
      .map((t) => t.textContent);
    expect(terms).toEqual(['Vendor ID', 'Product ID', 'Discriminator', 'Serial number']);
    expect(within(details).getByText('65521 (0xFFF1)')).toBeTruthy();
    expect(within(details).getByText(/find this device among others waiting to pair/)).toBeTruthy();
  });

  it('says in one quiet line when the code works, per protocol, and nothing extra for Z-Wave', async () => {
    const { user } = renderRepair(makeDevice({ codes: [matterCode(MATTER), homekitCode(HOMEKIT)] }));
    expect(screen.getByTestId('code-usage-note').textContent).toMatch(/Share it from your current app/);
    expect(screen.queryByText(/Initial Setup/)).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'HomeKit' }));
    expect(screen.getByTestId('code-usage-note').textContent).toMatch(/Invite people to your home/);
  });

  it('is for reading and copying: adding codes happens in Edit', () => {
    renderRepair(makeDevice({ codes: [matterCode(MATTER)] }));
    expect(screen.queryByRole('button', { name: 'Add another code' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Edit$/ })).toBeTruthy();
  });

  it('shows area and category as badges, and only manufacturer and model as the subtitle', () => {
    render(
      <RepairModal
        device={makeDevice({ codes: [matterCode(MATTER)], manufacturer: 'IKEA of Sweden', model: 'ALPSTUGA' })}
        area={AREAS[1]}
        category={CATEGORIES[0]}
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(screen.getByText('Office')).toBeTruthy();
    expect(screen.getByText('Lights')).toBeTruthy();
    expect(screen.getByText('IKEA of Sweden · ALPSTUGA')).toBeTruthy();
  });

  it('a single code shows no switch', () => {
    renderRepair(makeDevice({ codes: [matterCode(MATTER)] }));
    expect(screen.queryByRole('tablist', { name: 'Which code' })).toBeNull();
  });

  it('Z-Wave leads with the S2 PIN and shows the full DSK', () => {
    renderRepair(makeDevice({ codes: [zwave as unknown as Device['codes'][number]] }));
    expect(screen.getByTestId('zwave-pin').textContent).toBe('18234');
    expect(screen.getByRole('button', { name: 'Copy PIN' })).toBeTruthy();
    expect(within(screen.getByTestId('code-label')).getByText('18234', { selector: '.underline' })).toBeTruthy();
  });
});

describe('Device card', () => {
  it('shows a badge per protocol and the primary code', () => {
    render(
      <DeviceCard device={makeDevice({ codes: [matterCode(MATTER), homekitCode(HOMEKIT)] })} onActivate={vi.fn()} />
    );
    expect(screen.getByText('Matter')).toBeTruthy();
    expect(screen.getByText('HomeKit')).toBeTruthy();
    expect(screen.getByText(MATTER)).toBeTruthy();
  });

  it('shows the PIN for a Z-Wave device', () => {
    render(
      <DeviceCard
        device={makeDevice({
          codes: [
            {
              id: 'z',
              protocol: 'zwave',
              qrPayload: null,
              manualCode: DSK,
              decoded: { kind: 'manual', dsk: DSK, pin: '18234' },
              createdAt: '2026-11-01T00:00:00.000Z',
            },
          ],
        })}
        onActivate={vi.fn()}
      />
    );
    expect(screen.getByText('PIN 18234')).toBeTruthy();
    expect(screen.getByText('Z-Wave')).toBeTruthy();
    // No QR: the thumbnail is the protocol's mark, not a generic "PIN" box.
    expect(screen.getByRole('img', { name: 'Z-Wave code, no QR' }).textContent).toBe('ZW');
  });
});

describe("A new device's second code over plain HTTP", () => {
  async function toSecondCodeScreen() {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    render(<AddScanModal httpsPort={8443} onClose={vi.fn()} />, { lists: LISTS });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '34970112332');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText('Name'), 'Eve Energy');
    await user.click(screen.getByRole('button', { name: 'Add another code' }));
    return user;
  }

  it('offers Save and use live camera: saves the device, then opens it in Edit over HTTPS', async () => {
    vi.mocked(api.createDevice).mockResolvedValue(makeDevice({ id: 'new-eve' }));
    const user = await toSecondCodeScreen();

    expect(screen.queryByRole('link', { name: /Use live camera/ })).toBeNull();
    expect(screen.getByText('Saves the device first, then opens it with the camera ready.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save and use live camera' }));

    expect(api.createDevice).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Eve Energy', codes: [{ payload: MATTER, protocol: 'matter' }] })
    );
    expect(navigateTo).toHaveBeenCalledWith('https://localhost:8443/?scan=camera&device=new-eve&from=edit');
  });

  it('saveAndSwitchToHttps awaits onCreated before navigating away', async () => {
    vi.mocked(navigateTo).mockClear();
    vi.mocked(api.createDevice).mockResolvedValue(makeDevice({ id: 'new-eve' }));
    let resolveLink!: () => void;
    const onCreated = vi.fn(() => new Promise<void>((r) => (resolveLink = r)));

    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    render(<AddScanModal httpsPort={8443} onClose={vi.fn()} onCreated={onCreated} />, { lists: LISTS });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '34970112332');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Add another code' }));
    await user.click(screen.getByRole('button', { name: 'Save and use live camera' }));

    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-eve' }));
    expect(navigateTo).not.toHaveBeenCalled();
    resolveLink();
    await vi.waitFor(() =>
      expect(navigateTo).toHaveBeenCalledWith('https://localhost:8443/?scan=camera&device=new-eve&from=edit')
    );
  });

  it('a failed save stays put, says why, and does not switch', async () => {
    vi.mocked(navigateTo).mockClear();
    vi.mocked(api.createDevice).mockRejectedValue(new ApiClientError(409, 'DUPLICATE_PAYLOAD', 'exists'));
    const user = await toSecondCodeScreen();
    await user.click(screen.getByRole('button', { name: 'Save and use live camera' }));

    expect(await screen.findByText('One of these codes is already saved.')).toBeTruthy();
    expect(navigateTo).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save and use live camera' })).toHaveProperty('disabled', false);
  });

  it('suggests bookmarking the HTTPS address', async () => {
    await toSecondCodeScreen();
    expect(screen.getByTestId('https-bookmark-tip').textContent).toContain('https://localhost:8443/');
  });
});

describe('Saving a device with something to do after (a link)', () => {
  it('closes once saved, even when that fails, rather than offering to save it again', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    vi.mocked(api.createDevice).mockResolvedValue(makeDevice({ id: 'new-eve' }));
    const onClose = vi.fn();
    let finish!: () => void;
    const onCreated = vi.fn(() => new Promise<void>((_, reject) => (finish = () => reject(new Error('Link refused')))));
    render(<AddScanModal httpsPort={8443} onClose={onClose} onCreated={onCreated} />, { lists: LISTS });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await typeCode(user, '34970112332');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Saved, and linking: Save waits.
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-eve' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toHaveProperty('disabled', true);
    finish();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByText(/already saved|couldn’t be saved|Link refused/)).toBeNull();
    expect(api.createDevice).toHaveBeenCalledTimes(1);
  });
});

describe('Copying from the label', () => {
  const withQr = {
    ...matterCode(MATTER),
    qrPayload: 'MT:Y.K9042C00KA0648G00',
  } as Device['codes'][number];

  function renderWith(codes: Device['codes']) {
    render(<RepairModal device={makeDevice({ codes })} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} />);
    return userEvent.setup();
  }

  it('Copy code copies the code and Copy QR text copies the QR text', async () => {
    const user = renderWith([withQr]);
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenLastCalledWith(MATTER);
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Copy QR text' }));
    expect(writeText).toHaveBeenLastCalledWith('MT:Y.K9042C00KA0648G00');
  });

  it('when the browser blocks copying, says so and shows the text to select', async () => {
    const user = renderWith([withQr]);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('blocked'));
    document.execCommand = vi.fn(() => false);
    await user.click(screen.getByRole('button', { name: 'Copy QR text' }));
    expect(await screen.findByRole('button', { name: "Couldn't copy" })).toBeTruthy();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('MT:Y.K9042C00KA0648G00');
  });
});
