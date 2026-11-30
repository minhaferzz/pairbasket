import fsp from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';

const DAY_MS = 24 * 60 * 60 * 1000;

export type RestoreResult =
  | { ok: true }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'duplicate'; existingDeviceId: string };

/**
 * Soft delete for devices (MV-03).
 *
 * Deleting a device stamps `deleted_at` (and bumps `updated_at`, so delta-sync clients
 * polling `?updatedSince=` see the tombstone). The row and its photos are kept until
 * the retention window passes, so a mistaken delete can be restored from Trash.
 * Purging is the only path that removes rows or photo files.
 */
export class TrashService {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly sqlite: Database.Database,
    private readonly uploadsDir: string,
    readonly retentionDays: number
  ) {}

  /** Moves live devices to Trash. Returns the ids that were actually moved. */
  softDelete(ids: string[]): string[] {
    const now = new Date().toISOString();
    const stmt = this.sqlite.prepare(
      'UPDATE devices SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
    );
    const moved: string[] = [];
    this.sqlite.transaction(() => {
      for (const id of new Set(ids)) {
        if (stmt.run(now, now, id).changes > 0) moved.push(id);
      }
    })();
    return moved;
  }

  /**
   * Brings a device back from Trash. Refuses when a live device already holds the same
   * pairing code (it may have been re-added while this one was in Trash), because two
   * live entries for one code is exactly what duplicate detection exists to prevent.
   */
  restore(id: string): RestoreResult {
    const row = this.sqlite
      .prepare(
        `SELECT qr_payload AS qrPayload, manual_code AS manualCode
         FROM devices WHERE id = ? AND deleted_at IS NOT NULL`
      )
      .get(id) as { qrPayload: string | null; manualCode: string | null } | undefined;
    if (!row) return { ok: false, reason: 'not_found' };

    const conflict = this.sqlite
      .prepare(
        `SELECT id FROM devices
         WHERE deleted_at IS NULL AND id <> ?
           AND ((qr_payload IS NOT NULL AND qr_payload = ?)
             OR (manual_code IS NOT NULL AND manual_code = ?))
         LIMIT 1`
      )
      .get(id, row.qrPayload, row.manualCode) as { id: string } | undefined;
    if (conflict) return { ok: false, reason: 'duplicate', existingDeviceId: conflict.id };

    try {
      this.sqlite
        .prepare('UPDATE devices SET deleted_at = NULL, updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), id);
    } catch (err) {
      // The unique live-code indexes (MV-15) close the race between the check above and
      // this write; report it the same way as the check would have.
      if ((err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
        const winner = this.sqlite
          .prepare(
            `SELECT id FROM devices WHERE deleted_at IS NULL AND id <> ?
               AND ((qr_payload IS NOT NULL AND qr_payload = ?) OR (manual_code IS NOT NULL AND manual_code = ?))`
          )
          .get(id, row.qrPayload, row.manualCode) as { id: string } | undefined;
        return { ok: false, reason: 'duplicate', existingDeviceId: winner?.id ?? '' };
      }
      throw err;
    }
    return { ok: true };
  }

  /**
   * Permanently removes trashed devices (rows, tag links via cascade, and photo files).
   * Only ever touches rows that are already in Trash. Pass no ids to empty the Trash.
   */
  async purge(ids?: string[]): Promise<number> {
    const rows = (
      ids
        ? ids.map((id) =>
            this.sqlite
              .prepare(
                `SELECT id, sticker_image_path AS sticker, device_image_path AS device
                 FROM devices WHERE id = ? AND deleted_at IS NOT NULL`
              )
              .get(id)
          )
        : this.sqlite
            .prepare(
              `SELECT id, sticker_image_path AS sticker, device_image_path AS device
               FROM devices WHERE deleted_at IS NOT NULL`
            )
            .all()
    ).filter(Boolean) as { id: string; sticker: string | null; device: string | null }[];

    return this.deleteRows(rows);
  }

  /** Purges everything that has been in Trash longer than the retention window. */
  async purgeExpired(now = Date.now()): Promise<number> {
    const cutoff = new Date(now - this.retentionDays * DAY_MS).toISOString();
    const rows = this.sqlite
      .prepare(
        `SELECT id, sticker_image_path AS sticker, device_image_path AS device
         FROM devices WHERE deleted_at IS NOT NULL AND deleted_at < ?`
      )
      .all(cutoff) as { id: string; sticker: string | null; device: string | null }[];
    return this.deleteRows(rows);
  }

  /** The date a trashed device will be purged, for display. */
  purgeAt(deletedAt: string): string {
    return new Date(Date.parse(deletedAt) + this.retentionDays * DAY_MS).toISOString();
  }

  count(): number {
    const row = this.sqlite
      .prepare('SELECT COUNT(*) AS count FROM devices WHERE deleted_at IS NOT NULL')
      .get() as { count: number };
    return row.count;
  }

  /** Purges once now, then every 6 hours. The timer never keeps the process alive. */
  startSchedule(onPurged?: (count: number) => void): void {
    this.stopSchedule();
    const run = () => {
      this.purgeExpired()
        .then((count) => {
          if (count > 0) {
            console.log(`[Trash] Purged ${count} device(s) older than ${this.retentionDays} days`);
            onPurged?.(count);
          }
        })
        .catch((err) => console.error('[Trash] Purge failed:', err));
    };
    run();
    this.timer = setInterval(run, 6 * 60 * 60 * 1000);
    this.timer.unref();
  }

  stopSchedule(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async deleteRows(
    rows: { id: string; sticker: string | null; device: string | null }[]
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const del = this.sqlite.prepare('DELETE FROM devices WHERE id = ? AND deleted_at IS NOT NULL');
    let deleted = 0;
    this.sqlite.transaction(() => {
      for (const row of rows) deleted += del.run(row.id).changes;
    })();
    // Files go only after the rows are gone: a crash in between leaves an orphaned
    // photo (harmless) rather than a restorable device pointing at a missing file.
    for (const row of rows) {
      for (const rel of [row.sticker, row.device]) {
        if (rel) await fsp.unlink(path.join(this.uploadsDir, path.basename(rel))).catch(() => {});
      }
    }
    return deleted;
  }
}
