import { Directory, File, Paths } from 'expo-file-system';

/**
 * Where files made for sharing or saving go: backups, spreadsheets and label images, all of
 * which can hold pairing codes. They can't be deleted the moment the share sheet closes (the
 * app they went to may still be reading them), so the folder is emptied when the app starts
 * and before each new export instead.
 */
const exportsDir = () => new Directory(Paths.cache, 'exports');

/** Empties the exports folder. Never throws: a file still in use is left for next time. */
export function clearExports(): void {
  try {
    const dir = exportsDir();
    if (dir.exists) dir.delete();
  } catch {
    // Left for the next clear.
  }
}

/** A new, empty place for an export named `filename`, after clearing earlier exports. */
export function exportFile(filename: string): File {
  clearExports();
  const dir = exportsDir();
  dir.create({ intermediates: true, idempotent: true });
  return new File(dir, filename);
}
