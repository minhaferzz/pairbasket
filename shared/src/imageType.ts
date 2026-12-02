/** The photo formats PairBasket keeps: what the web app and both phones can show. */
export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

/**
 * The image type from a file's first bytes, or null for anything else (HEIC, GIF, not an
 * image). Read from the bytes, not a name or a client's Content-Type, which can say anything.
 */
export function imageType(bytes: Uint8Array): ImageType | null {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The file extension for an image type. */
export const IMAGE_EXTENSIONS: Record<ImageType, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};
