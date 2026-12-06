import type { ExportBundle, ImportSummary } from '@pairbasket/shared';
import type Database from 'better-sqlite3';
import { createVaultStore } from '../db/vaultStore.js';
import { HomeAssistantSettings } from './homeAssistant.js';

export type { ImportSummary };

/**
 * Every live device and list as a `vault.json` bundle (for exports, backups and the mirror),
 * with the Home Assistant devices set aside on the matching screen, when there are any.
 */
export function buildExportBundle(sqlite: Database.Database, appVersion: string): ExportBundle {
  const bundle = createVaultStore(sqlite).exportBundle(appVersion);
  const ignored = new HomeAssistantSettings(sqlite).ignored();
  return ignored.length ? { ...bundle, homeAssistantIgnored: ignored } : bundle;
}
