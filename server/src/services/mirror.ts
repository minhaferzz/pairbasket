import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { buildExportBundle } from './exportImport.js';

/**
 * Keeps `/data/vault.json` automatically synced with SQLite via atomic
 * temp-file + fsync + rename writes.
 */
export class VaultMirrorService {
  private timer: NodeJS.Timeout | null = null;
  private writing: Promise<void> = Promise.resolve();
  private lastSyncedAt: string | null = null;

  constructor(
    private readonly sqlite: Database.Database,
    private readonly mirrorPath: string,
    private readonly appVersion: string,
    private enabled: boolean
  ) {}

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getLastSyncedAt(): string | null {
    return this.lastSyncedAt;
  }

  schedule(): void {
    if (!this.enabled) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flushNow();
    }, 150);
  }

  async flushNow(): Promise<void> {
    if (!this.enabled) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const task = this.writing.then(async () => {
      const bundle = buildExportBundle(this.sqlite, this.appVersion);
      const json = JSON.stringify(bundle, null, 2) + '\n';
      const dir = path.dirname(this.mirrorPath);
      await fsp.mkdir(dir, { recursive: true });
      const tmpPath = `${this.mirrorPath}.tmp`;
      const fh = await fsp.open(tmpPath, 'w');
      try {
        await fh.writeFile(json, 'utf8');
        await fh.sync();
      } finally {
        await fh.close();
      }
      await fsp.rename(tmpPath, this.mirrorPath);
      this.lastSyncedAt = bundle.exportedAt;
    });

    this.writing = task.catch((err) => {
      console.error('[VaultMirror] Failed to write vault.json:', err);
    });
    return task;
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  exists(): boolean {
    return fs.existsSync(this.mirrorPath);
  }
}
