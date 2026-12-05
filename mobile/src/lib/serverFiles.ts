import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { exportFile } from './exportFiles';
import { here } from './hardware';

/**
 * Files to and from the server, for Settings › Backups. Downloads land in the cache and open
 * the share sheet, so a copy can go to Files, Drive, email or another app.
 */
export async function downloadAndShare(
  source: { url: string; headers: Record<string, string> },
  filename: string,
  mimeType: string
): Promise<void> {
  let file: File;
  try {
    file = await File.downloadFileAsync(source.url, exportFile(filename), {
      headers: source.headers,
      idempotent: true,
    });
  } catch (err) {
    // Not a NetworkError: the server may well have answered (an old backup since removed).
    throw new Error(`Couldn’t download ${filename}. ${err instanceof Error ? err.message : ''}`.trim());
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error(`Sharing isn’t available on this ${here()}.`);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
}

/** Writes a file made on the phone (a copy of its vault) to the cache and opens the share sheet. */
export async function shareTextFile(text: string, filename: string, mimeType: string): Promise<void> {
  const file = exportFile(filename);
  file.create();
  // Written in full before the share sheet reads it.
  await file.write(text);
  if (!(await Sharing.isAvailableAsync())) throw new Error(`Sharing isn’t available on this ${here()}.`);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
}

/** Lets the person choose a backup file, and reads it. Null when they cancel. */
export async function chooseBackupFile(): Promise<{ name: string; text: string } | null> {
  // Loaded here rather than at the top: an app built before the picker was added would
  // otherwise fail on startup, not just here.
  let DocumentPicker: typeof import('expo-document-picker');
  try {
    DocumentPicker = await import('expo-document-picker');
  } catch {
    throw new Error('Choosing a file needs a newer build of the app. Rebuild it, then try again.');
  }
  const picked = await DocumentPicker.getDocumentAsync({
    // Any file: phones often label a .json as plain text or unknown. The contents are checked after.
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  const asset = picked.canceled ? null : picked.assets[0];
  if (!asset) return null;
  // The picker's copy has codes in it, and once read it isn't needed.
  const copy = new File(asset.uri);
  const text = await copy.text();
  try {
    copy.delete();
  } catch {
    // The cache is cleared by the system in time.
  }
  return { name: asset.name, text };
}
