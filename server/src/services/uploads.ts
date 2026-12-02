import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

export type PhotoKind = 'sticker' | 'device';

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * The photo files in the uploads folder. New files get random names, so nothing a client sends
 * (a device id from sync, say) ends up in a path; and every stored name is taken as a bare file
 * name and checked to resolve inside the folder before it's read, written or removed.
 */
export class UploadsFolder {
  private readonly root: string;

  constructor(dir: string) {
    this.root = path.resolve(dir);
  }

  /** The full path of a stored photo file name. Throws for anything that isn't one. */
  file(name: string): string {
    const base = path.basename(name);
    const full = path.resolve(this.root, base);
    if (!base || base === '.' || base === '..' || path.dirname(full) !== this.root) {
      throw new Error(`Not a photo file name: ${JSON.stringify(name)}`);
    }
    return full;
  }

  /** The full path of a stored name, or null when it isn't a photo file name. */
  tryFile(name: string): string | null {
    try {
      return this.file(name);
    } catch {
      return null;
    }
  }

  /** A new, random file name for a photo, keeping a known image extension (else .jpg). */
  newName(kind: PhotoKind, extension: string): string {
    const ext = extension.toLowerCase();
    return `${kind}-${crypto.randomUUID()}${IMAGE_EXTENSIONS.has(ext) ? ext : '.jpg'}`;
  }

  /** Removes a stored photo; a missing file or a bad name is no error. */
  async remove(name: string | null | undefined): Promise<void> {
    const full = name ? this.tryFile(name) : null;
    if (full) await fsp.unlink(full).catch(() => {});
  }
}
