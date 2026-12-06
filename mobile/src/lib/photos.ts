import { RecordIdSchema, type SqlDb } from '@pairbasket/shared';

/**
 * Sticker photos on the phone. Each is a file in the app's own folder, with a row in `photos`
 * saying which device it belongs to, which server copy it matches, and what's waiting.
 *
 * With a server connected, a sync (after the vault's own) sends photos added or removed here,
 * then brings in photos added or changed there. The device records carry the server's photo
 * path, so a path the phone's row doesn't match means a new photo to download.
 */

export type PhotoKind = 'sticker';
const KIND: PhotoKind = 'sticker';

/** Where photo files live: the app's folder on the phone, a temporary one in tests. */
export interface PhotoFiles {
  /** Copies a picked or taken photo into the folder under `name`. */
  save(sourceUri: string, name: string): Promise<void>;
  remove(name: string): void;
  uri(name: string): string;
  /** The files in the folder, to clear out ones nothing points to. */
  list(): string[];
}

/** The server's photo endpoints. */
export interface PhotoTransport {
  /** Uploads a photo; resolves to the server's path for it. Null when the device isn't there. */
  upload(deviceId: string, fileUri: string): Promise<string | null>;
  /** Downloads the device's photo into the folder as `name`. False when the server has no file for it. */
  download(deviceId: string, name: string): Promise<boolean>;
  remove(deviceId: string): Promise<void>;
}

interface PhotoRow {
  device_id: string;
  file: string | null;
  server_path: string | null;
  pending: 'upload' | 'delete' | null;
}

export class PhotoStore {
  constructor(
    private readonly db: SqlDb,
    private readonly files: PhotoFiles,
    private readonly now: () => number = Date.now
  ) {}

  private row(deviceId: string): PhotoRow | undefined {
    return this.db.get<PhotoRow>(
      'SELECT device_id, file, server_path, pending FROM photos WHERE device_id = ? AND kind = ?',
      deviceId,
      KIND
    );
  }

  private made = 0;

  /** A new file name each time, even within one millisecond, so a replaced photo's file never collides. */
  private fileName(deviceId: string): string {
    RecordIdSchema.parse(deviceId);
    return `${deviceId}-${KIND}-${this.now()}-${++this.made}.jpg`;
  }

  /** Each device's sticker photo on the phone, as a file uri. */
  all(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const r of this.db.all<{ device_id: string; file: string }>(
      'SELECT device_id, file FROM photos WHERE kind = ? AND file IS NOT NULL',
      KIND
    )) {
      out[r.device_id] = this.files.uri(r.file);
    }
    return out;
  }

  /** Sets a device's sticker photo from a picked or taken image. `syncing`: send it to the server. */
  async set(deviceId: string, sourceUri: string, syncing: boolean): Promise<void> {
    const name = this.fileName(deviceId);
    await this.files.save(sourceUri, name);
    const old = this.row(deviceId);
    this.db.run(
      `INSERT INTO photos (device_id, kind, file, server_path, pending) VALUES (?, ?, ?, NULL, ?)
       ON CONFLICT(device_id, kind) DO UPDATE SET file = excluded.file, server_path = NULL, pending = excluded.pending`,
      deviceId,
      KIND,
      name,
      syncing ? 'upload' : null
    );
    if (old?.file) this.files.remove(old.file);
  }

  /** Removes a device's sticker photo. With a server, the removal is sent at the next sync. */
  remove(deviceId: string, syncing: boolean): void {
    const old = this.row(deviceId);
    if (!old) return;
    if (old.file) this.files.remove(old.file);
    if (syncing && old.server_path) {
      this.db.run("UPDATE photos SET file = NULL, pending = 'delete' WHERE device_id = ? AND kind = ?", deviceId, KIND);
    } else {
      this.db.run('DELETE FROM photos WHERE device_id = ? AND kind = ?', deviceId, KIND);
    }
  }

  /**
   * A local merge: the kept device takes the first photo among the others when it has none,
   * as the server's merge does. (With a server, the server's merge does it and the next sync
   * brings the photo.)
   */
  async adopt(targetId: string, sourceIds: string[]): Promise<void> {
    if (this.row(targetId)?.file) return;
    const from = sourceIds.map((id) => this.row(id)).find((r) => r?.file);
    if (from?.file) await this.set(targetId, this.files.uri(from.file), false);
  }

  /** Connecting a server: photos it doesn't have yet are sent at the next sync. */
  begin(): void {
    this.db.run("UPDATE photos SET pending = 'upload' WHERE server_path IS NULL AND file IS NOT NULL");
  }

  /** Stopping sync: the photos stay, as photos of this phone's vault only. */
  stop(): void {
    this.db.transaction(() => {
      this.db.run("DELETE FROM photos WHERE pending = 'delete'");
      this.db.run('UPDATE photos SET server_path = NULL, pending = NULL');
      // The devices' photo paths are the server's; without a server they mean nothing.
      this.db.run('UPDATE devices SET sticker_image_path = NULL, device_image_path = NULL');
    });
  }

  /**
   * Sends what's waiting, then brings the phone in line with the server's photo paths, which
   * the vault's sync has just pulled. Throws when the server can't be reached; what was done
   * stays done.
   */
  async sync(transport: PhotoTransport): Promise<void> {
    // Removals first.
    for (const r of this.db.all<PhotoRow>(
      "SELECT device_id, file, server_path, pending FROM photos WHERE pending = 'delete'"
    )) {
      await transport.remove(r.device_id);
      // The server copy is gone now; drop the delete row unless a new photo replaced it.
      this.db.transaction(() => {
        const current = this.row(r.device_id);
        this.db.run('UPDATE devices SET sticker_image_path = NULL WHERE id = ?', r.device_id);
        if (current?.pending === 'delete') {
          this.db.run('DELETE FROM photos WHERE device_id = ? AND kind = ?', r.device_id, KIND);
        }
      });
    }

    const serverPath = (deviceId: string) =>
      this.db.get<{ path: string | null }>('SELECT sticker_image_path AS path FROM devices WHERE id = ?', deviceId);

    // New photos taken here.
    for (const r of this.db.all<PhotoRow>(
      "SELECT device_id, file, server_path, pending FROM photos WHERE pending = 'upload'"
    )) {
      const device = serverPath(r.device_id);
      if (!device || !r.file) {
        this.forget(r);
        continue;
      }
      // The server already has a photo for this device (another phone, or the web app added
      // one, or this device was folded into one that has one): the server's is kept, as a
      // merge does, and comes down below.
      if (device.path) {
        this.forget(r);
        continue;
      }
      let path: string | null;
      try {
        path = await transport.upload(r.device_id, this.files.uri(r.file));
      } catch (err) {
        // The server refused this photo itself (too big, not an image): it stays on the phone
        // and isn't sent again, so it can't hold up the rest. Anything else (no answer, signed
        // out, server trouble) stops this sync and the photo is sent next time.
        if (!isPhotoRefused(err)) throw err;
        this.db.transaction(() => {
          const current = this.row(r.device_id);
          if (current?.pending === 'upload' && current.file === r.file) {
            this.db.run('UPDATE photos SET pending = NULL WHERE device_id = ? AND kind = ?', r.device_id, KIND);
          }
        });
        continue;
      }
      if (path === null) {
        this.db.transaction(() => {
          const current = this.row(r.device_id);
          if (current?.pending === 'upload' && current.file === r.file) this.forget(current);
        });
        continue;
      }
      this.db.transaction(() => {
        const current = this.row(r.device_id);
        if (current?.pending === 'upload' && current.file === r.file) {
          // The phone's copy of the device learns the server's path now, not at the next pull,
          // so the photo isn't taken for one the server doesn't have.
          this.db.run(
            'UPDATE photos SET server_path = ?, pending = NULL WHERE device_id = ? AND kind = ?',
            path,
            r.device_id,
            KIND
          );
          this.db.run('UPDATE devices SET sticker_image_path = ? WHERE id = ?', path, r.device_id);
        } else if (!current) {
          // The user removed the photo locally before server_path was recorded: queue a delete.
          this.db.run(
            "INSERT INTO photos (device_id, kind, file, server_path, pending) VALUES (?, ?, NULL, ?, 'delete')",
            r.device_id,
            KIND,
            path
          );
          this.db.run('UPDATE devices SET sticker_image_path = ? WHERE id = ?', path, r.device_id);
        } else if (current.pending === 'delete') {
          if (!current.server_path) {
            this.db.run('UPDATE photos SET server_path = ? WHERE device_id = ? AND kind = ?', path, r.device_id, KIND);
          }
          this.db.run('UPDATE devices SET sticker_image_path = ? WHERE id = ?', path, r.device_id);
        }
        // Else the user replaced the photo while uploading: keep the replacement pending and leave
        // devices.sticker_image_path untouched so the next sync doesn't drop the new photo.
      });
    }

    // The server's photos: download new or changed ones, drop ones it removed.
    const devices = this.db.all<{ id: string; path: string | null }>(
      'SELECT id, sticker_image_path AS path FROM devices'
    );
    for (const d of devices) {
      const r = this.row(d.id);
      if (r?.pending) continue;
      if (!d.path) {
        // Removed on the server: drop the copy of it. (A photo that never matched a server
        // copy is left alone.)
        if (r?.server_path) this.forget(r);
        continue;
      }
      if (r?.server_path === d.path && r.file) continue;
      const name = this.fileName(d.id);
      if (!(await transport.download(d.id, name))) continue;
      let removeFile: string | null = name;
      this.db.transaction(() => {
        const current = this.row(d.id);
        const currentDevice = serverPath(d.id);
        if (current?.pending || currentDevice?.path !== d.path) return;
        this.db.run(
          `INSERT INTO photos (device_id, kind, file, server_path, pending) VALUES (?, ?, ?, ?, NULL)
           ON CONFLICT(device_id, kind) DO UPDATE SET file = excluded.file, server_path = excluded.server_path, pending = NULL`,
          d.id,
          KIND,
          name,
          d.path
        );
        removeFile = current?.file && current.file !== name ? current.file : null;
      });
      if (removeFile) this.files.remove(removeFile);
    }
    this.sweep();
  }

  private forget(r: PhotoRow): void {
    if (r.file) this.files.remove(r.file);
    this.db.run('DELETE FROM photos WHERE device_id = ? AND kind = ?', r.device_id, KIND);
  }

  /** Clears photos of devices that are gone, and files nothing points to. */
  sweep(): void {
    for (const r of this.db.all<PhotoRow>(
      'SELECT device_id, file, server_path, pending FROM photos WHERE device_id NOT IN (SELECT id FROM devices)'
    )) {
      this.forget(r);
    }
    const kept = new Set(
      this.db.all<{ file: string }>('SELECT file FROM photos WHERE file IS NOT NULL').map((r) => r.file)
    );
    for (const name of this.files.list()) if (!kept.has(name)) this.files.remove(name);
  }
}

/** Statuses where the server turned down the photo itself, so sending it again can't help. */
const REFUSED = new Set([400, 413, 415, 422]);

/** Whether an upload failed because of the photo, not the connection, the key or the server. */
export function isPhotoRefused(err: unknown): boolean {
  return (
    err instanceof Error && err.name === 'ApiClientError' && REFUSED.has((err as Error & { status: number }).status)
  );
}

/** The longest side a kept photo is stored at: plenty to read a sticker, a fraction of a camera photo's size. */
export const PHOTO_MAX_SIDE = 1600;

/**
 * The size to shrink a photo to so its longest side is at most `max`, keeping its shape.
 * Null when it's already that small (it's kept as it is).
 */
export function fitWithin(
  width: number,
  height: number,
  max = PHOTO_MAX_SIDE
): { width: number; height: number } | null {
  const longest = Math.max(width, height);
  if (!(longest > max)) return null;
  const scale = max / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

// The image type from a file's first bytes: shared with the server, which checks uploads the same way.
export { imageType } from '@pairbasket/shared';
