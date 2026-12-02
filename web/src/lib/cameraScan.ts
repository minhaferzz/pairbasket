import { isSelfDescribingCode } from '@pairbasket/shared';

import { decodeQrFromImageData } from './qrScanner.js';

/*
 * The live camera scanner's frame reader. Where the browser has its own QR detector
 * (Chrome on Android, macOS and ChromeOS) that reads frames; elsewhere (Safari, Firefox,
 * Chrome on Windows and Linux) zxing does, in a worker.
 */

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
interface BarcodeDetectorClass {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

/** The browser's BarcodeDetector, if it says it can read QR codes. Some expose the class but no formats. */
export async function nativeQrDetector(
  global: { BarcodeDetector?: BarcodeDetectorClass } = globalThis as never
): Promise<BarcodeDetectorLike | null> {
  const BD = global.BarcodeDetector;
  if (typeof BD !== 'function') return null;
  try {
    const formats = (await BD.getSupportedFormats?.()) ?? [];
    if (!formats.includes('qr_code')) return null;
    return new BD({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

/** A pairing code (Matter, HomeKit, Z-Wave) if one was read, otherwise the first code. */
export function pickCode(texts: string[]): string | null {
  const clean = texts.map((t) => t.trim()).filter(Boolean);
  return clean.find((t) => isSelfDescribingCode(t)) ?? clean[0] ?? null;
}

export interface FrameReader {
  engine: 'native' | 'zxing';
  /** The code in the current video frame, or null. */
  read(video: HTMLVideoElement): Promise<string | null>;
}

/**
 * Reads frames with the native detector when there is one. Every third empty frame zxing
 * also has a look, since it reads some labels the native one misses (white on black).
 * A native detector that starts throwing is dropped for zxing.
 */
export async function createFrameReader(): Promise<FrameReader> {
  let native = await nativeQrDetector();
  const canvas = document.createElement('canvas');
  let emptyFrames = 0;

  const zxing = async (video: HTMLVideoElement): Promise<string | null> => {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return null;
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, vw, vh);
    return decodeQrFromImageData(ctx.getImageData(0, 0, vw, vh));
  };

  const reader: FrameReader = {
    engine: native ? 'native' : 'zxing',
    async read(video) {
      if (native) {
        try {
          const hit = pickCode((await native.detect(video)).map((c) => c.rawValue));
          if (hit) {
            emptyFrames = 0;
            return hit;
          }
          emptyFrames += 1;
          return emptyFrames % 3 === 0 ? zxing(video) : null;
        } catch {
          native = null;
          reader.engine = 'zxing';
        }
      }
      return zxing(video);
    },
  };
  return reader;
}

/**
 * Stops the camera. The torch goes off first, and the tracks stop a moment later: stopping
 * a track with the torch still on crashes the camera on some Android phones.
 */
export async function stopStream(stream: MediaStream, torchOn: boolean): Promise<void> {
  const [track] = stream.getVideoTracks();
  if (torchOn && track) {
    try {
      await track.applyConstraints({ advanced: [{ torch: false } as MediaTrackConstraintSet] });
      await new Promise((r) => setTimeout(r, 150));
    } catch {
      // No torch control after all: stop anyway.
    }
  }
  for (const t of stream.getTracks()) t.stop();
}

/** What went wrong starting the camera, in words a person can act on. */
export function cameraErrorMessage(err: unknown): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access is blocked for this site. Allow the camera in the browser’s site settings (the icon beside the address), then try again. Or use Photo.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is busy in another app or tab. Close it there, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera found on this device. Use Photo or Type code instead.';
    default:
      return err instanceof Error && err.message
        ? `The camera didn’t start: ${err.message}`
        : 'The camera didn’t start. Use Photo or Type code instead.';
  }
}
