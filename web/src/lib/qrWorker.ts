/**
 * Decodes QR codes off the page's main thread, so the camera preview and the rest of the
 * page stay smooth while frames are being read. Started by qrScanner.ts.
 */
import { zxingReadCodes, type ReaderOptions } from './qrZxing.js';

export interface DecodeRequest {
  id: number;
  imageData: ImageData;
  options?: ReaderOptions;
}

export type DecodeReply = { id: number; texts: string[] } | { id: number; error: string };

// The worker's own global, typed narrowly: the app's TypeScript setup has the page's types,
// not the worker ones, and the two clash if both are loaded.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<DecodeRequest>) => void) | null;
  postMessage(message: DecodeReply): void;
};

scope.onmessage = async (event: MessageEvent<DecodeRequest>) => {
  const { id, imageData, options } = event.data;
  try {
    const texts = await zxingReadCodes(imageData, options);
    scope.postMessage({ id, texts } satisfies DecodeReply);
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies DecodeReply);
  }
};
