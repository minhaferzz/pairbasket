import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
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
 * What went wrong, for the backup log the web and mobile apps show, without the server's own
 * file paths (the full error is in the server's log, or in the backup log with DEBUG_ERRORS).
 */
function describeFailure(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOSPC') return 'The disk is full.';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'The backups folder can’t be written to.';
  return 'The backup couldn’t be saved. The server log has the details.';
}

/**
 * Takes out of a database copy what isn't to be in backups: the Home Assistant access token.
 * VACUUM rewrites the file, so the deleted value isn't left in its free pages. (The server's own
 * API key stays: restoring the copy is how the server is moved, key and all.)
 */
export function withoutSecretsForBackup(dbFile: string): void {
  const copy = new Database(dbFile);
  try {
    // A plain file, with no -wal beside it once closed.
    copy.pragma('journal_mode = DELETE');
    // A vault from before settings existed (a pre-migration snapshot of a very old one) has none.
    const hasSettings = copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
    if (hasSettings) copy.prepare("DELETE FROM settings WHERE key = 'ha_token'").run();
    const hasIntegrationCache = copy
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'integration_cache'")
      .get();
    if (hasIntegrationCache) copy.exec('DELETE FROM integration_cache');
    copy.exec('VACUUM');
  } finally {
    copy.close();
  }
}

/**
 * Manages safe SQLite snapshots (via better-sqlite3 `.backup()`) and JSON snapshots.
 */
export class BackupService {
  private task: ScheduledTask | null = null;
  /** The snapshot being written: one at a time, and shutdown waits for it. */
  private running: Promise<BackupLogEntry> | null = null;

  constructor(
    private readonly sqlite: Database.Database,
    private readonly backupsDir: string,
    private readonly appVersion: string,
    private readonly retention: number,
    /** DEBUG_ERRORS: the error itself in the backup log, paths and all. */
    private readonly debugErrors = false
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

  /**
   * Saves a snapshot. While one is being written, another request (Back up now pressed
   * twice, or the schedule firing meanwhile) gets that one rather than starting a second.
   */
  runSnapshot(kind: 'manual' | 'scheduled' = 'manual'): Promise<BackupLogEntry> {
    this.running ??= this.writeSnapshot(kind).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Resolves once no snapshot is being written (for shutdown, before the database closes). */
  async idle(): Promise<void> {
    await this.running?.catch(() => undefined);
  }

  private async writeSnapshot(kind: 'manual' | 'scheduled'): Promise<BackupLogEntry> {
    const id = newId();
    const createdAt = new Date().toISOString();
    // The time first, so the names sort oldest first for pruning; the id's end keeps two in
    // the same millisecond apart.
    const stamp = `${createdAt.replace(/[:.]/g, '-')}-${id.slice(-8)}`;
    const dbFile = path.join(this.backupsDir, `pairbasket-${stamp}.db`);
    const jsonFile = path.join(this.backupsDir, `pairbasket-${stamp}.json`);
    const jsonPart = `${jsonFile}.part`;

    try {
      await fsp.mkdir(this.backupsDir, { recursive: true });
      // Safe WAL-consistent snapshot using SQLite backup API
      await this.sqlite.backup(dbFile);
      withoutSecretsForBackup(dbFile);

      // Companion JSON snapshot, written whole or not at all.
      const bundle = buildExportBundle(this.sqlite, this.appVersion);
      await fsp.writeFile(jsonPart, JSON.stringify(bundle, null, 2) + '\n', 'utf8');
      await fsp.rename(jsonPart, jsonFile);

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
      // Nothing half-written is left to be listed, downloaded or counted toward retention.
      await Promise.all([dbFile, jsonFile, jsonPart].map((f) => fsp.rm(f, { force: true }).catch(() => {})));
      console.error('[BackupService] Backup failed:', err);
      const msg = this.debugErrors ? (err instanceof Error ? err.message : String(err)) : describeFailure(err);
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
    const snapshot = (f: string) => /^pairbasket-/.test(f);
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

  resolveSnapshotFile(id: string, format: 'db' | 'json'): { fullPath: string; filename: string } | null {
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
