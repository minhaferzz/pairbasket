import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
import { isSelfDescribingCode } from '@mattervault/shared';
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

let modulePrepared = false;

function ensureZXing(): void {
  if (modulePrepared) return;
  prepareZXingModule({
    overrides: {
      locateFile: (filePath: string, prefix: string) => {
        if (filePath.endsWith('.wasm')) return zxingWasmUrl;
        return prefix + filePath;
      },
    },
  });
  modulePrepared = true;
}

export interface DecodeFileResult {
  text: string;
  /** A Matter, HomeKit or Z-Wave pairing QR code, rather than some other QR code. */
  isPairingCode: boolean;
  allFound: string[];
}

/** Matter (MT:), HomeKit (X-HM://) or Z-Wave (90…) pairing QR codes. */
const isPairingQrText = (text: string): boolean => isSelfDescribingCode(text);

async function readImageDataCodes(
  imageData: ImageData,
  extraOptions?: ReaderOptions
): Promise<string[]> {
  ensureZXing();
  const results = await readBarcodes(imageData, {
    formats: ['QRCode'],
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: true,
    downscaleThreshold: 800,
    maxNumberOfSymbols: 8,
    ...extraOptions,
  });
  return results.map((r) => r.text.trim()).filter(Boolean);
}

/**
 * Decodes QR code(s) from a video frame or ImageData using zxing-wasm.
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
      img.onerror = () => reject(new Error('Could not decode image'));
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
  ensureZXing();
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
