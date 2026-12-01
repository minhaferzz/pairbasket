import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import cron, { type ScheduledTask } from 'node-cron';
import { newId } from '../utils/id.js';
import { buildExportBundle } from './exportImport.js';

export interface BackupLogEntry {
  id: string;
  kind: string;
  status: string;
  filePath: string | null;
  sizeBytes: number | null;
  createdAt: string;
  errorMessage: string | null;
  /**
   * Whether the snapshot's files are still on disk. Only the newest `retention` are kept,
   * so older log rows stay as history but can no longer be downloaded.
   */
  available: boolean;
}

/**
 * Manages safe SQLite snapshots (via better-sqlite3 `.backup()`) and JSON snapshots.
 */
export class BackupService {
  private task: ScheduledTask | null = null;

  constructor(
    private readonly sqlite: Database.Database,
    private readonly backupsDir: string,
    private readonly appVersion: string,
    private readonly retention: number
  ) {}

  startSchedule(cronExpr: string): void {
    this.stopSchedule();
    if (!cron.validate(cronExpr)) {
      console.warn(`[BackupService] Invalid cron expression "${cronExpr}", skipping schedule`);
      return;
    }
    this.task = cron.schedule(cronExpr, () => {
      void this.runSnapshot('scheduled');
    });
  }

  stopSchedule(): void {
    if (this.task) {
      this.task.stop();
      this.task = null;
    }
  }

  async runSnapshot(kind: 'manual' | 'scheduled' = 'manual'): Promise<BackupLogEntry> {
    const id = newId();
    const createdAt = new Date().toISOString();
    const stamp = createdAt.replace(/[:.]/g, '-');
    const dbFile = path.join(this.backupsDir, `pairbasket-${stamp}.db`);
    const jsonFile = path.join(this.backupsDir, `pairbasket-${stamp}.json`);

    try {
      await fsp.mkdir(this.backupsDir, { recursive: true });
      // Safe WAL-consistent snapshot using SQLite backup API
      await this.sqlite.backup(dbFile);

      // Companion JSON snapshot
      const bundle = buildExportBundle(this.sqlite, this.appVersion);
      await fsp.writeFile(jsonFile, JSON.stringify(bundle, null, 2) + '\n', 'utf8');

      const stat = await fsp.stat(dbFile);
      this.sqlite
        .prepare(
          `INSERT INTO backup_logs (id, kind, status, file_path, size_bytes, created_at, error_message)
           VALUES (?, ?, 'success', ?, ?, ?, NULL)`
        )
        .run(id, kind, path.basename(dbFile), stat.size, createdAt);

      await this.pruneOldSnapshots();

      return {
        id,
        kind,
        status: 'success',
        filePath: path.basename(dbFile),
        sizeBytes: stat.size,
        createdAt,
        errorMessage: null,
        available: true,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.sqlite
        .prepare(
          `INSERT INTO backup_logs (id, kind, status, file_path, size_bytes, created_at, error_message)
           VALUES (?, ?, 'failed', NULL, NULL, ?, ?)`
        )
        .run(id, kind, createdAt, msg);

      return {
        id,
        kind,
        status: 'failed',
        filePath: null,
        sizeBytes: null,
        createdAt,
        errorMessage: msg,
        available: false,
      };
    }
  }

  private async pruneOldSnapshots(): Promise<void> {
    if (!fs.existsSync(this.backupsDir)) return;
    const files = await fsp.readdir(this.backupsDir);
    // Backups made before the rename are called mattervault-…; they count toward the limit too, and
    // sort before pairbasket-… ones, so the oldest go first.
    const snapshot = (f: string) => /^(pairbasket|mattervault)-/.test(f);
    const dbFiles = files.filter((f) => snapshot(f) && f.endsWith('.db')).sort();
    const jsonFiles = files.filter((f) => snapshot(f) && f.endsWith('.json')).sort();

    for (const list of [dbFiles, jsonFiles]) {
      while (list.length > this.retention) {
        const oldest = list.shift();
        if (oldest) {
          await fsp.unlink(path.join(this.backupsDir, oldest)).catch(() => {});
        }
      }
    }
  }

  listLogs(limit = 30): BackupLogEntry[] {
    const rows = this.sqlite
      .prepare(
        `SELECT id, kind, status, file_path AS filePath, size_bytes AS sizeBytes,
                created_at AS createdAt, error_message AS errorMessage
         FROM backup_logs
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(limit) as Omit<BackupLogEntry, 'available'>[];
    return rows.map((row) => ({
      ...row,
      available:
        row.status === 'success' &&
        !!row.filePath &&
        fs.existsSync(path.join(this.backupsDir, path.basename(row.filePath))),
    }));
  }

  resolveSnapshotFile(
    id: string,
    format: 'db' | 'json'
  ): { fullPath: string; filename: string } | null {
    const row = this.sqlite
      .prepare(
        `SELECT file_path AS filePath, status
         FROM backup_logs
         WHERE id = ?`
      )
      .get(id) as { filePath: string | null; status: string } | undefined;

    if (!row || row.status !== 'success' || !row.filePath) {
      return null;
    }

    const base = path.basename(row.filePath);
    const filename = format === 'json' ? base.replace(/\.db$/i, '.json') : base;
    const backupsRoot = path.resolve(this.backupsDir);
    const fullPath = path.resolve(backupsRoot, filename);

    if (!fullPath.startsWith(backupsRoot + path.sep) || !fs.existsSync(fullPath)) {
      return null;
    }

    return { fullPath, filename };
  }
}
