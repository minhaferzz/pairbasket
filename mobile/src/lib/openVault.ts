import type { Connection } from './api';
import type { LocalVault } from './localVault';
import type { Prefs } from './storage';
import { hasVaultData } from './syncEngine';

export interface OpenedVault {
  local: LocalVault;
  connection: Connection | null;
  prefs: Prefs;
}

/**
 * Opens the phone's vault with what was saved: the server connection, if any, and the app's
 * preferences. A saved connection whose vault isn't recording changes yet (the app was updated
 * from before sync, or stopped mid-connect) starts recording, sending what the phone has.
 * Expired Trash is cleared. Throws when the vault can't be opened (a migration that fails, a
 * full disk), for the app to say so with a way to try again.
 */
export async function openVault(deps: {
  createLocal: () => LocalVault;
  loadConnection: () => Promise<Connection | null>;
  loadPrefs: () => Promise<Prefs>;
}): Promise<OpenedVault> {
  const local = deps.createLocal();
  const prefs = await deps.loadPrefs();
  const connection = await deps.loadConnection();
  if (connection && !local.sync.recording) local.sync.begin(local.store, hasVaultData(local.store));
  local.purgeExpired();
  return { local, connection, prefs };
}
