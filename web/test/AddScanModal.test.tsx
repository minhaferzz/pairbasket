import type { ParseResponse } from '@pairbasket/shared';
import { act, screen, waitFor } from '@testing-library/react';
import { refreshed, render } from './queries.js';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATEGORIES, AREAS, makeDevice } from './fixtures.js';

vi.mock('../src/lib/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api.js')>();
  return {
    ...actual,
    api: {
      ...(await import('./apiMock.js')).reads(),
      parsePayload: vi.fn(),
      createDevice: vi.fn(),
      uploadDeviceImage: vi.fn(),
      createArea: vi.fn(),
    },
  };
});
// The wasm QR decoder isn't loadable in jsdom; manual entry never calls it.
vi.mock('../src/lib/qrScanner.js', () => ({
  decodeQrFromFile: vi.fn(),
  decodeQrFromImageData: vi.fn(),
  resizeImageForUpload: vi.fn(),
}));

import { AddScanModal } from '../src/components/AddScanModal.js';
import { ApiClientError } from '@pairbasket/shared';
import { api } from '../src/lib/api.js';
import { decodeQrFromFile, resizeImageForUpload } from '../src/lib/qrScanner.js';

/** The vault's areas and categories, as the dialogs read them. */
const LISTS = { areas: AREAS, categories: CATEGORIES };

const MANUAL = '3497-011-2332';
const QR = 'MT:Y.K9042C00KA0648G00';

/** A /parse answer for a Matter code; `qrPayload` and `manualCode` describe the code itself. */
function parseResult(
  overrides: Partial<ParseResponse> & { qrPayload?: string | null; manualCode?: string } = {}
): ParseResponse {
  const { qrPayload = null, manualCode = '34970112332', ...rest } = overrides;
  return {
    inputType: 'manual',
    code: {
      protocol: 'matter',
      qrPayload,
      manualCode,
      decoded: { kind: 'manual', shortDiscriminator: 15, passcode: 20202021, payloadCount: 1 },
    },
    allPayloads: [],
    dcl: null,
    duplicateDeviceId: null,
    duplicateBlocking: Boolean(rest.duplicateDeviceId),
    ...rest,
  } as ParseResponse;
}

/** A promise the test resolves by hand, to control the order responses arrive in. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const DEBOUNCE_MS = 300;

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setup() {
  vi.useFakeTimers();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const props = {
    onClose: vi.fn(),
  };
  render(<AddScanModal {...props} />, { lists: LISTS });
  return { user, props };
}

async function openTypeCode(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('tab', { name: 'Type code' }));
  return screen.getByLabelText('Pairing code');
}

/** Replaces the field's contents in one step, as a paste would. */
async function enter(user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) {
  await user.clear(input);
  await user.click(input);
  await user.paste(text);
}

const onDetails = () => screen.queryByText('Step 2 of 2 · Details') !== null;
const onCodeStep = () => screen.queryByText('Step 1 of 2 · Get the code') !== null;

/** Types a code, lets the check run, and continues to the details step. */
async function typeAndContinue(user: ReturnType<typeof userEvent.setup>, code = MANUAL) {
  await enter(user, await openTypeCode(user), code);
  await advance(DEBOUNCE_MS);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await advance(0);
}

beforeEach(() => {
  vi.mocked(api.parsePayload).mockResolvedValue(parseResult());
});

describe('AddScanModal · step 1, Type code', () => {
  it('starts on step 1 with three ways to get the code', () => {
    setup();
    expect(onCodeStep()).toBe(true);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Camera', 'Photo', 'Type code']);
    expect(screen.queryByText('Manual Entry')).toBeNull();
  });

  it('a bad checksum is pointed out after a pause, and never sent to the server', async () => {
    const { user } = setup();
    await enter(user, await openTypeCode(user), '3497-011-2333');

    // Quiet while typing: the code might not be finished yet.
    expect(screen.queryByText(/check digit|checksum|invalid/i)).toBeNull();
    await advance(900);
    expect(screen.getByText(/check digit|checksum|invalid/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', true);
    await advance(DEBOUNCE_MS * 2);
    expect(api.parsePayload).not.toHaveBeenCalled();
  });

  it('waits for typing to pause, then checks the code once', async () => {
    const { user } = setup();
    await user.type(await openTypeCode(user), MANUAL);

    expect(api.parsePayload).not.toHaveBeenCalled();
    await advance(DEBOUNCE_MS);
    expect(api.parsePayload).toHaveBeenCalledTimes(1);
    expect(api.parsePayload).toHaveBeenCalledWith(MANUAL, 'matter');
    expect(screen.getByText('Valid Matter manual code')).toBeTruthy();
    // Checking a code never jumps ahead on its own.
    expect(onCodeStep()).toBe(true);
  });

  it('a change within the pause cancels the earlier check', async () => {
    const { user } = setup();
    const input = await openTypeCode(user);
    await enter(user, input, MANUAL);
    await advance(DEBOUNCE_MS - 100);
    await enter(user, input, QR);
    await advance(DEBOUNCE_MS);

    expect(api.parsePayload).toHaveBeenCalledTimes(1);
    expect(api.parsePayload).toHaveBeenCalledWith(QR, undefined);
  });

  it('a slow answer for an earlier input is ignored', async () => {
    const slow = deferred<ParseResponse>();
    vi.mocked(api.parsePayload)
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(parseResult({ inputType: 'qr', qrPayload: QR }));
    const { user } = setup();
    const input = await openTypeCode(user);

    await enter(user, input, MANUAL);
    await advance(DEBOUNCE_MS); // first request now in flight
    await enter(user, input, QR);
    await advance(DEBOUNCE_MS); // second request answers
    expect(screen.getByText('Valid Matter QR code')).toBeTruthy();

    await act(async () => slow.resolve(parseResult()));
    expect(screen.queryByText('Valid Matter manual code')).toBeNull();
    expect(screen.getByText('Valid Matter QR code')).toBeTruthy();
  });

  it('Continue goes to the details step with the code pinned at the top', async () => {
    const { user } = setup();
    await typeAndContinue(user);

    expect(onDetails()).toBe(true);
    expect(screen.getByText('Matter · manual code')).toBeTruthy();
    expect(screen.getByTestId('confirmed-code').textContent).toBe('34970112332');
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('Enter before the pause has run checks straight away and continues', async () => {
    const { user } = setup();
    await enter(user, await openTypeCode(user), MANUAL);
    await user.keyboard('{Enter}');
    await advance(0);

    expect(api.parsePayload).toHaveBeenCalledTimes(1);
    expect(onDetails()).toBe(true);
    await advance(DEBOUNCE_MS);
    expect(api.parsePayload).toHaveBeenCalledTimes(1); // the pending check was cancelled
  });

  it('flags a code that is already saved while typing', async () => {
    vi.mocked(api.parsePayload).mockResolvedValue(parseResult({ duplicateDeviceId: 'dev-1' }));
    const { user } = setup();
    await enter(user, await openTypeCode(user), MANUAL);
    await advance(DEBOUNCE_MS);
    expect(screen.getByText(/Already saved/)).toBeTruthy();
  });
});

describe('AddScanModal · step 2, Details', () => {
  it('fills manufacturer and model from the DCL', async () => {
    vi.mocked(api.parsePayload).mockResolvedValue(
      parseResult({ dcl: { vendorName: 'Acme', productName: 'Smart Plug', deviceType: null, source: 'live' } })
    );
    const { user } = setup();
    await typeAndContinue(user);

    expect(screen.getByLabelText('Manufacturer')).toHaveProperty('value', 'Acme');
    expect(screen.getByLabelText('Model')).toHaveProperty('value', 'Smart Plug');
  });

  it('Change goes back to step 1 and keeps what you typed, which the DCL never overwrites', async () => {
    const { user } = setup();
    await typeAndContinue(user);
    await user.type(screen.getByLabelText('Name'), 'Desk Lamp');
    await user.type(screen.getByLabelText('Model'), 'My own model');

    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(onCodeStep()).toBe(true);
    expect(screen.getByLabelText('Pairing code')).toHaveProperty('value', '');

    vi.mocked(api.parsePayload).mockResolvedValue(
      parseResult({
        inputType: 'qr',
        qrPayload: QR,
        dcl: { vendorName: 'Acme', productName: 'Smart Plug', deviceType: null, source: 'live' },
      })
    );
    await typeAndContinue(user, QR);
    expect(screen.getByText('Matter · QR code')).toBeTruthy();
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Desk Lamp');
    expect(screen.getByLabelText('Model')).toHaveProperty('value', 'My own model');
  });

  it('a duplicate is explained and cannot be saved', async () => {
    vi.mocked(api.parsePayload).mockResolvedValue(parseResult({ duplicateDeviceId: 'dev-1' }));
    const { user } = setup();
    await typeAndContinue(user);

    expect(screen.getByText(/already saved, so it can't be added again/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Save & add another' })).toHaveProperty('disabled', true);
  });

  it('Save saves the device and closes', async () => {
    vi.mocked(api.createDevice).mockResolvedValue(makeDevice());
    const { user, props } = setup();
    await typeAndContinue(user);
    await user.type(screen.getByLabelText('Name'), 'Desk Lamp');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await advance(0);

    expect(api.createDevice).toHaveBeenCalledWith(
      expect.objectContaining({ codes: [{ payload: '34970112332', protocol: 'matter' }], name: 'Desk Lamp' })
    );
    expect(refreshed()).toEqual(['devices', 'meta', 'tags']);
    expect(props.onClose).toHaveBeenCalled();
  });

  it('Save & add another saves, keeps area and category, and returns to step 1', async () => {
    vi.mocked(api.createDevice).mockResolvedValue(makeDevice());
    const { user, props } = setup();
    await typeAndContinue(user);
    await user.type(screen.getByLabelText('Name'), 'Desk Lamp');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Area' }), 'Office');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Lights');
    await user.click(screen.getByRole('button', { name: 'Save & add another' }));
    await advance(0);

    expect(api.createDevice).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Desk Lamp', areaId: 'area-office', categoryId: 'cat-light' })
    );
    expect(refreshed()).toEqual(['devices', 'meta', 'tags']);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(onCodeStep()).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('Saved Desk Lamp to Office. Type the next code.');
    expect(screen.getByLabelText('Pairing code')).toHaveProperty('value', '');

    // The next device starts with an empty name but the same area and category.
    await typeAndContinue(user);
    expect(screen.getByLabelText('Name')).toHaveProperty('value', '');
    expect(screen.getByRole('combobox', { name: 'Area' })).toHaveProperty('value', 'area-office');
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveProperty('value', 'cat-light');
  });

  it('a 409 on save says the code already exists and keeps the form open', async () => {
    vi.mocked(api.createDevice).mockRejectedValue(
      new ApiClientError(409, 'DUPLICATE_PAYLOAD', 'A device with this pairing code already exists')
    );
    const { user, props } = setup();
    await typeAndContinue(user);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await advance(0);

    expect(screen.getByText('One of these codes is already saved.')).toBeTruthy();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(onDetails()).toBe(true);
  });
});

describe('AddScanModal · camera tab over plain HTTP', () => {
  function renderModal(httpsPort: number | null) {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    render(<AddScanModal httpsPort={httpsPort} onClose={vi.fn()} />, { lists: LISTS });
  }

  it('offers photo and the HTTPS switch as equal choices when an HTTPS port exists', () => {
    renderModal(8443);
    const photo = screen.getByText('Take photo').closest('label')!;
    const https = screen.getByRole('link', { name: /Use live camera \(HTTPS\)/ });
    expect(https.getAttribute('href')).toBe('https://localhost:8443/?scan=camera');
    // Same size: both full width of their column and the same height.
    for (const el of [photo, https]) expect(el.className).toMatch(/\bh-11\b.*\bw-full\b|\bw-full\b.*\bh-11\b/);
  });

  it('without an HTTPS port, offers photo only and points to HTTPS setups', () => {
    renderModal(null);
    expect(screen.getByText('Take photo')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /HTTPS/ })).toBeNull();
    expect(screen.getByText(/Tailscale Serve or your reverse proxy/)).toBeTruthy();
  });
});

describe('AddScanModal · scan several devices', () => {
  const ORIGINAL_CREATE = URL.createObjectURL;
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:sticker');
    URL.revokeObjectURL = vi.fn();
    vi.mocked(decodeQrFromFile).mockResolvedValue({ text: QR, isPairingCode: true } as never);
    vi.mocked(resizeImageForUpload).mockResolvedValue(new Blob(['x']));
    vi.mocked(api.parsePayload).mockResolvedValue(
      parseResult({ inputType: 'qr', qrPayload: QR, manualCode: '34970112332' })
    );
    vi.mocked(api.createDevice).mockResolvedValue(makeDevice({ id: 'new-1' }));
    vi.mocked(api.uploadDeviceImage).mockResolvedValue({ ok: true, path: 'x.jpg' });
  });
  afterEach(() => {
    URL.createObjectURL = ORIGINAL_CREATE;
  });

  function renderModal() {
    const props = {
      onClose: vi.fn(),
      onReviewIncomplete: vi.fn(),
    };
    render(<AddScanModal {...props} />, { lists: LISTS });
    return { props, user: userEvent.setup() };
  }
  const toggle = () => screen.getByRole('switch', { name: 'Scan several devices' });
  async function uploadSticker(user: ReturnType<typeof userEvent.setup>) {
    const input = document.querySelector<HTMLInputElement>('input[type=file]:not([capture])')!;
    await user.upload(input, new File(['png'], 'sticker.png', { type: 'image/png' }));
  }

  it('is a switch, off by default, shown on the camera and upload tabs but not manual entry', async () => {
    const { user } = renderModal();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText('Put them in')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Photo' }));
    expect(toggle()).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('turning it on reveals the area picker, which starts on "no area"', async () => {
    const { user } = renderModal();
    await user.click(toggle());
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Put them in')).toBeTruthy();
    expect(screen.getByDisplayValue('No area yet (sort later)')).toBeTruthy();
  });

  it('saves each sticker straight away into the chosen area, then counts it with a Review link', async () => {
    const { user, props } = renderModal();
    await user.click(screen.getByRole('tab', { name: 'Photo' }));
    await user.click(toggle());
    await user.selectOptions(screen.getByDisplayValue('No area yet (sort later)'), 'Office');
    await uploadSticker(user);

    await waitFor(() =>
      expect(api.createDevice).toHaveBeenCalledWith(
        expect.objectContaining({ codes: [{ payload: QR, protocol: 'matter' }], areaId: 'area-office' })
      )
    );
    expect(api.uploadDeviceImage).toHaveBeenCalledWith('new-1', 'sticker', expect.any(Blob), 'sticker.jpg');
    expect(await screen.findByText(/Saved 34970112332 to Office\. Ready for the next one\./)).toBeTruthy();
    expect(screen.getByText('1 saved')).toBeTruthy();
    // Stays in the scanner rather than going to the details step.
    expect(screen.getByText('Step 1 of 2 · Get the code')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Review' }));
    expect(props.onReviewIncomplete).toHaveBeenCalled();
    expect(refreshed()).toEqual(['devices', 'meta', 'tags']);
  });

  it('with no area chosen, saves with no area', async () => {
    const { user } = renderModal();
    await user.click(screen.getByRole('tab', { name: 'Photo' }));
    await user.click(toggle());
    await uploadSticker(user);
    await waitFor(() => expect(api.createDevice).toHaveBeenCalledWith(expect.objectContaining({ areaId: null })));
  });

  it('skips a code that is already saved', async () => {
    vi.mocked(api.parsePayload).mockResolvedValue(parseResult({ qrPayload: QR, duplicateDeviceId: 'dev-9' }));
    const { user } = renderModal();
    await user.click(screen.getByRole('tab', { name: 'Photo' }));
    await user.click(toggle());
    await uploadSticker(user);

    expect(await screen.findByText(/Already saved \(skipped\)/)).toBeTruthy();
    expect(api.createDevice).not.toHaveBeenCalled();
    expect(screen.queryByText(/^\d+ saved$/)).toBeNull();
  });

  it('switched off, a scan goes to the details step with the sticker photo, instead of saving', async () => {
    const { user } = renderModal();
    await user.click(screen.getByRole('tab', { name: 'Photo' }));
    await uploadSticker(user);
    expect(await screen.findByText('Step 2 of 2 · Details')).toBeTruthy();
    expect(screen.getByText('Matter · QR code')).toBeTruthy();
    expect(screen.getByAltText('Your sticker')).toBeTruthy();
    expect(api.createDevice).not.toHaveBeenCalled();
  });

  it('counts a device whose photo failed to upload, and says so, rather than losing it', async () => {
    vi.mocked(api.uploadDeviceImage).mockRejectedValue(new Error('Network error'));
    const { user } = renderModal();
    await user.click(screen.getByRole('tab', { name: 'Photo' }));
    await user.click(toggle());
    await uploadSticker(user);

    expect(
      await screen.findByText(/Saved 34970112332\. Its sticker photo couldn’t be uploaded: add it from the device\./)
    ).toBeTruthy();
    expect(screen.getByText('1 saved')).toBeTruthy();
    expect(api.createDevice).toHaveBeenCalledTimes(1);
  });

  it('a photo that fails to upload after Save keeps the device and clears the form, so Save can’t repeat it', async () => {
    vi.mocked(api.uploadDeviceImage).mockRejectedValue(new Error('Network error'));
    const { user, props } = renderModal();
    await user.click(screen.getByRole('tab', { name: 'Photo' }));
    await uploadSticker(user);
    await screen.findByText('Step 2 of 2 · Details');
    await user.type(screen.getByLabelText('Name'), 'Desk Lamp');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText(/Saved Desk Lamp\. Its sticker photo couldn’t be uploaded: add it from the device\./)
    ).toBeTruthy();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Step 1 of 2 · Get the code')).toBeTruthy();
    expect(api.createDevice).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/already saved/i)).toBeNull();
  });

  it('typed codes go to details even when Scan several devices was switched on first', async () => {
    const { user } = renderModal();
    await user.click(toggle());
    await user.click(screen.getByRole('tab', { name: 'Type code' }));
    await user.type(screen.getByLabelText('Pairing code'), '34970112332');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Step 2 of 2 · Details')).toBeTruthy();
    expect(api.createDevice).not.toHaveBeenCalled();
  });
});
