import { isSelfDescribingCode } from '@pairbasket/shared';
import type { DecodeReply, DecodeRequest } from './qrWorker.js';
import type { ReaderOptions } from './qrZxing.js';

/*
 * Decoding happens in a worker (qrWorker.ts), so the camera preview and the page stay smooth.
 * Where a worker can't start (old browsers, tests), it falls back to the page itself.
 */
let worker: Worker | null = null;
let workerBroken = typeof Worker === 'undefined';
let nextId = 1;
const pending = new Map<number, { resolve: (texts: string[]) => void; reject: (err: Error) => void }>();
const WORKER_TIMEOUT_MS = 15_000;

function failWorker(reason: string): void {
  workerBroken = true;
  worker?.terminate();
  worker = null;
  for (const p of pending.values()) p.reject(new Error(reason));
  pending.clear();
}

function getWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./qrWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    failWorker('QR worker unavailable');
    return null;
  }
  worker.onmessage = (event: MessageEvent<DecodeReply>) => {
    const reply = event.data;
    const p = pending.get(reply.id);
    if (!p) return;
    pending.delete(reply.id);
    if ('error' in reply) p.reject(new Error(reply.error));
    else p.resolve(reply.texts);
  };
  worker.onerror = () => failWorker('QR worker failed');
  return worker;
}

async function readOnPage(imageData: ImageData, options?: ReaderOptions): Promise<string[]> {
  const { zxingReadCodes } = await import('./qrZxing.js');
  return zxingReadCodes(imageData, options);
}

/** Every QR code in the image: in the worker when it's running, otherwise on the page. */
async function readImageDataCodes(imageData: ImageData, options?: ReaderOptions): Promise<string[]> {
  const w = getWorker();
  if (!w) return readOnPage(imageData, options);
  const id = nextId++;
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('timeout'));
      }, WORKER_TIMEOUT_MS);
      pending.set(id, {
        resolve: (t) => {
          clearTimeout(timer);
          resolve(t);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      // The pixels are handed over rather than copied; the caller doesn't reuse them.
      w.postMessage({ id, imageData, options } satisfies DecodeRequest, [imageData.data.buffer]);
    });
  } catch (err) {
    // A worker that times out or dies is abandoned for the rest of the session. The pixels
    // went with it, so this frame is skipped; the next one is decoded on the page.
    if (err instanceof Error && (err.message === 'timeout' || err.message.startsWith('QR worker'))) {
      failWorker(err.message);
      return [];
    }
    throw err;
  }
}

/** Starts the worker and its decoder early, so the first camera frame decodes at once. */
export function warmUpDecoder(): void {
  const w = getWorker();
  if (!w) return;
  const blank = new ImageData(8, 8);
  void readImageDataCodes(blank).catch(() => undefined);
}

export interface DecodeFileResult {
  text: string;
  /** A Matter, HomeKit or Z-Wave pairing QR code, rather than some other QR code. */
  isPairingCode: boolean;
  allFound: string[];
}

/** Matter (MT:), HomeKit (X-HM://) or Z-Wave (90…) pairing QR codes. */
const isPairingQrText = (text: string): boolean => isSelfDescribingCode(text);

/**
 * Decodes QR code(s) from a video frame or ImageData with zxing.
 */
export async function decodeQrFromImageData(
  imageData: ImageData,
  extraOptions?: ReaderOptions
): Promise<string | null> {
  const texts = await readImageDataCodes(imageData, extraOptions);
  if (texts.length === 0) return null;
  const pairingMatch = texts.find(isPairingQrText);
  return pairingMatch ?? texts[0];
}

async function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () =>
        reject(
          new Error(
            /hei[cf]/i.test(file.type) || (file instanceof File && /\.hei[cf]$/i.test(file.name))
              ? 'This browser can’t open HEIC photos. Take a screenshot of the photo, or set the iPhone camera to Most Compatible (Settings › Camera › Formats).'
              : 'Couldn’t open this image. Try a JPEG or PNG.'
          )
        );
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function renderCropToImageData(
  img: HTMLImageElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  crop: { sx: number; sy: number; sw: number; sh: number; maxEdge: number; filter?: string }
): ImageData {
  const scale = Math.min(1, crop.maxEdge / Math.max(crop.sw, crop.sh));
  const targetW = Math.max(1, Math.round(crop.sw * scale));
  const targetH = Math.max(1, Math.round(crop.sh * scale));
  canvas.width = targetW;
  canvas.height = targetH;
  ctx.filter = crop.filter ?? 'none';
  ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, targetW, targetH);
  return ctx.getImageData(0, 0, targetW, targetH);
}

/**
 * Multi-scale, multi-crop QR decoding on an uploaded or camera-captured photo.
 * Stops immediately if a pairing QR (Matter, HomeKit or Z-Wave) is found; otherwise
 * remembers any other QR found so the UI can report what was actually scanned.
 */
export async function decodeQrFromFile(file: Blob): Promise<DecodeFileResult | null> {
  const img = await loadImageElement(file);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const allFound = new Set<string>();

  const passes: Array<{
    sx: number;
    sy: number;
    sw: number;
    sh: number;
    maxEdge: number;
    filter?: string;
    options?: ReaderOptions;
  }> = [
    // Pass 1: Full image at up to 1600px
    { sx: 0, sy: 0, sw: w, sh: h, maxEdge: 1600 },
    // Pass 2: Tight center crops for small Matter stickers
    { sx: w * 0.2, sy: h * 0.2, sw: w * 0.6, sh: h * 0.6, maxEdge: 1400 },
    { sx: w * 0.325, sy: h * 0.325, sw: w * 0.35, sh: h * 0.35, maxEdge: 1400 },
    // Pass 3: 2x2 overlapping quadrant tiles for off-center stickers
    { sx: 0, sy: 0, sw: w * 0.6, sh: h * 0.6, maxEdge: 1400 },
    { sx: w * 0.4, sy: 0, sw: w * 0.6, sh: h * 0.6, maxEdge: 1400 },
    { sx: 0, sy: h * 0.4, sw: w * 0.6, sh: h * 0.6, maxEdge: 1400 },
    { sx: w * 0.4, sy: h * 0.4, sw: w * 0.6, sh: h * 0.6, maxEdge: 1400 },
    // Pass 4: GlobalHistogram binarizer + contrast boost for glossy/unevenly lit stickers
    {
      sx: w * 0.2,
      sy: h * 0.2,
      sw: w * 0.6,
      sh: h * 0.6,
      maxEdge: 1400,
      filter: 'contrast(140%) grayscale(100%)',
      options: { binarizer: 'GlobalHistogram' },
    },
  ];

  for (const pass of passes) {
    const data = renderCropToImageData(img, canvas, ctx, pass);
    const hits = await readImageDataCodes(data, pass.options);
    for (const text of hits) {
      allFound.add(text);
    }
    const pairing = hits.find(isPairingQrText);
    if (pairing) {
      return {
        text: pairing,
        isPairingCode: true,
        allFound: [...allFound],
      };
    }
  }

  if (allFound.size > 0) {
    const list = [...allFound];
    return {
      text: list[0],
      isPairingCode: false,
      allFound: list,
    };
  }

  return null;
}

/**
 * Resizes an uploaded image in-browser via Canvas so no server-side sharp native
 * dependency is needed.
 */
export async function resizeImageForUpload(file: Blob, maxEdge = 1400): Promise<Blob> {
  const img = await loadImageElement(file);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.drawImage(img, 0, 0, outW, outH);

  return await new Promise<Blob>((resolve) => {
    canvas.toBlob((blob) => resolve(blob ?? file), 'image/jpeg', 0.86);
  });
}
