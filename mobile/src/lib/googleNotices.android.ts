import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

import noticesFile from '@/generated/google-notices.txt';

import type { GoogleNotices } from './googleNotices';

export type { GoogleNotices } from './googleNotices';

let loaded: Promise<GoogleNotices> | null = null;

/** Reads src/generated/google-notices.txt, an asset rather than part of the JavaScript bundle. */
export function loadGoogleNotices(): Promise<GoogleNotices | null> {
  loaded ??= (async () => {
    const asset = Asset.fromModule(noticesFile);
    await asset.downloadAsync();
    if (!asset.localUri) throw new Error('The notices file is missing.');
    return JSON.parse(await new File(asset.localUri).text()) as GoogleNotices;
  })().catch((err: unknown) => {
    loaded = null; // Try again next time.
    throw err;
  });
  return loaded;
}
