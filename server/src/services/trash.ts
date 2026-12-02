import fsp from 'node:fs/promises';
import path from 'node:path';
import type { PurgedDevice, RestoreResult, VaultStore } from '@pairbasket/shared';

export type { RestoreResult };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Soft delete for devices (MV-03).
 *
 * Deleting a device stamps `deleted_at` (and bumps `updated_at`, so delta-sync clients
 * polling `?updatedSince=` see the tombstone). The row and its photos are kept until
 * the retention window passes, so a mistaken delete can be restored from Trash.
 * Purging is the only path that removes rows or photo files. The rules live in the shared
 * VaultStore; this adds the photo files and the purge schedule.
 */
export class TrashService {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: VaultStore,
    private readonly uploadsDir: string,
    readonly retentionDays: number
  ) {}

  /** Moves live devices to Trash. Returns the ids that were actually moved. */
  softDelete(ids: string[]): string[] {
    return this.store.softDelete(ids);
  }

  /** Brings a device back, unless a live device holds one of its codes now. */
  restore(id: string): RestoreResult {
    return this.store.restore(id);
  }

  /**
   * Permanently removes trashed devices (rows, codes and tag links, then photo files).
   * Only ever touches rows that are already in Trash. Pass no ids to empty the Trash.
   */
  async purge(ids?: string[]): Promise<number> {
    return this.deleteFiles(this.store.purge({ ids }));
  }

  /** Purges everything that has been in Trash longer than the retention window. */
  async purgeExpired(now = Date.now()): Promise<number> {
    const olderThan = new Date(now - this.retentionDays * DAY_MS).toISOString();
    return this.deleteFiles(this.store.purge({ olderThan }));
  }

  /** The date a trashed device will be purged, for display. */
  purgeAt(deletedAt: string): string {
    return new Date(Date.parse(deletedAt) + this.retentionDays * DAY_MS).toISOString();
  }

  count(): number {
    return this.store.stats().trashed;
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

  /**
   * Files go only after the rows are gone: a crash in between leaves an orphaned photo
   * (harmless) rather than a restorable device pointing at a missing file.
   */
  private async deleteFiles(purged: PurgedDevice[]): Promise<number> {
    for (const row of purged) {
      for (const rel of [row.sticker, row.device]) {
        if (rel) await fsp.unlink(path.join(this.uploadsDir, path.basename(rel))).catch(() => {});
      }
    }
    return purged.length;
  }
}
