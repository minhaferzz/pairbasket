import type { ExportBundle, ImportOptions, ImportSummary } from '@pairbasket/shared';
import type Database from 'better-sqlite3';
import { createVaultStore } from '../db/vaultStore.js';

export type { ImportSummary };

/** Every live device and list as a `vault.json` bundle (for backups and the mirror). */
export function buildExportBundle(sqlite: Database.Database, appVersion: string): ExportBundle {
  return createVaultStore(sqlite).exportBundle(appVersion);
}

export function importVaultBundle(
  sqlite: Database.Database,
  rawBundle: unknown,
  options: ImportOptions
): ImportSummary {
  return createVaultStore(sqlite).importBundle(rawBundle, options);
}
