import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export type { ReaderOptions };

let prepared = false;

function ensureZXing(): void {
  if (prepared) return;
  prepareZXingModule({
    overrides: {
      locateFile: (filePath: string, prefix: string) => (filePath.endsWith('.wasm') ? zxingWasmUrl : prefix + filePath),
    },
  });
  prepared = true;
}

/**
 * Every QR code zxing finds in one image. Runs wherever it's called: in the decode worker
 * (qrWorker.ts), or on the page when a worker isn't available.
 */
export async function zxingReadCodes(imageData: ImageData, extraOptions?: ReaderOptions): Promise<string[]> {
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
