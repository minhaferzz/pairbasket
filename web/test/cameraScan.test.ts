import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/qrScanner.js', () => ({ decodeQrFromImageData: vi.fn() }));

import {
  cameraErrorMessage,
  createFrameReader,
  nativeQrDetector,
  pickCode,
  stopStream,
} from '../src/lib/cameraScan.js';
import { decodeQrFromImageData } from '../src/lib/qrScanner.js';

const MATTER = 'MT:Y.K9042C00KA0648G00';

function fakeDetectorClass(formats: string[], detect: () => Promise<{ rawValue: string }[]>) {
  return class {
    static getSupportedFormats = () => Promise.resolve(formats);
    detect = detect;
  };
}

describe('nativeQrDetector', () => {
  it('is null without a BarcodeDetector', async () => {
    expect(await nativeQrDetector({})).toBeNull();
  });

  it('is null when the detector lists no QR support (Chrome on Windows and Linux)', async () => {
    const BarcodeDetector = fakeDetectorClass([], async () => []);
    expect(await nativeQrDetector({ BarcodeDetector } as never)).toBeNull();
  });

  it('is a detector when QR codes are supported', async () => {
    const BarcodeDetector = fakeDetectorClass(['ean_13', 'qr_code'], async () => []);
    expect(await nativeQrDetector({ BarcodeDetector } as never)).not.toBeNull();
  });
});

describe('pickCode', () => {
  it('prefers a pairing code over another QR in the same frame', () => {
    expect(pickCode(['https://example.com', ` ${MATTER} `])).toBe(MATTER);
  });

  it('falls back to the first code, and null for none', () => {
    expect(pickCode(['https://example.com'])).toBe('https://example.com');
    expect(pickCode(['', '  '])).toBeNull();
  });
});

describe('createFrameReader', () => {
  const video = { videoWidth: 0, videoHeight: 0 } as HTMLVideoElement;

  beforeEach(() => {
    vi.mocked(decodeQrFromImageData).mockReset();
    delete (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
  });

  it('reads frames with the native detector when it supports QR', async () => {
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = fakeDetectorClass(['qr_code'], async () => [
      { rawValue: MATTER },
    ]);
    const reader = await createFrameReader();
    expect(reader.engine).toBe('native');
    expect(await reader.read(video)).toBe(MATTER);
  });

  it('switches to zxing for good when the native detector throws', async () => {
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = fakeDetectorClass(['qr_code'], async () => {
      throw new Error('detector lost');
    });
    const reader = await createFrameReader();
    // The video has no size yet, so zxing reads nothing; what matters is the switch.
    expect(await reader.read(video)).toBeNull();
    expect(reader.engine).toBe('zxing');
  });

  it('uses zxing when there is no native detector', async () => {
    const reader = await createFrameReader();
    expect(reader.engine).toBe('zxing');
  });
});

describe('stopStream', () => {
  function fakeStream() {
    const calls: string[] = [];
    const track = {
      applyConstraints: vi.fn(async () => void calls.push('torch off')),
      stop: vi.fn(() => void calls.push('stop')),
    };
    const stream = { getVideoTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
    return { stream, track, calls };
  }

  it('turns the torch off before stopping the camera', async () => {
    const { stream, calls } = fakeStream();
    await stopStream(stream, true);
    expect(calls).toEqual(['torch off', 'stop']);
  });

  it('just stops when the torch is off', async () => {
    const { stream, track, calls } = fakeStream();
    await stopStream(stream, false);
    expect(track.applyConstraints).not.toHaveBeenCalled();
    expect(calls).toEqual(['stop']);
  });

  it('still stops when the torch can’t be turned off', async () => {
    const { stream, track, calls } = fakeStream();
    track.applyConstraints.mockRejectedValueOnce(new Error('no torch'));
    await stopStream(stream, true);
    expect(calls).toEqual(['stop']);
  });
});

describe('cameraErrorMessage', () => {
  const named = (name: string) => Object.assign(new Error('raw browser text'), { name });

  it('explains each kind of failure', () => {
    expect(cameraErrorMessage(named('NotAllowedError'))).toMatch(/blocked for this site/);
    expect(cameraErrorMessage(named('NotReadableError'))).toMatch(/busy in another app/);
    expect(cameraErrorMessage(named('NotFoundError'))).toMatch(/No camera found/);
  });

  it('keeps the browser’s message for anything else', () => {
    expect(cameraErrorMessage(new Error('Something odd'))).toBe('The camera didn’t start: Something odd');
    expect(cameraErrorMessage('?')).toMatch(/didn’t start/);
  });
});
