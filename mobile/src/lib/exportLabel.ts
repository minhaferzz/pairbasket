import { File, Paths } from 'expo-file-system';
import { Album, Asset, requestPermissionsAsync } from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

const ALBUM = 'MatterVault';

/** Same rule as the web app's file names (web/src/lib/labelCard.ts, sanitizeFilename). */
export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^a-z0-9-_]+/gi, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'device';
}

/** A copy of the capture under a readable name, so the saved or shared file is called that. */
function named(tmpUri: string, filename: string): File {
  const target = new File(Paths.cache, filename);
  if (target.exists) target.delete();
  new File(tmpUri).copy(target);
  return target;
}

/**
 * Android: saves the PNG to the phone's photos, in a MatterVault album (it also shows in
 * the Files app under Images). Android doesn't let apps choose Downloads itself, and this is
 * where Android keeps saved images. Asks only for permission to add photos, not to read them.
 */
async function downloadOnAndroid(file: File): Promise<void> {
  const permission = await requestPermissionsAsync(true);
  if (!permission.granted) {
    throw new Error('MatterVault needs permission to add photos to save the image. You can allow it in Settings › Apps.');
  }
  const album = await Album.get(ALBUM);
  if (album) {
    await Asset.create(file.uri, album);
  } else {
    const asset = await Asset.create(file.uri);
    await Album.create(ALBUM, [asset], true);
  }
}

/**
 * Hands a PNG captured from the screen to the person: Download on Android, the share sheet
 * on iPhone (Save Image, Save to Files, Messages, Print). Returns a confirmation to show,
 * or null when the share sheet speaks for itself.
 */
export async function deliverPng(tmpUri: string, filename: string): Promise<string | null> {
  const file = named(tmpUri, filename);
  if (Platform.OS === 'android') {
    await downloadOnAndroid(file);
    return `Saved ${filename} to Photos, in the ${ALBUM} album.`;
  }
  await Sharing.shareAsync(file.uri, { mimeType: 'image/png', UTI: 'public.png' });
  return null;
}
