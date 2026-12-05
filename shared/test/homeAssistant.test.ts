import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CURRENT_VAULT_SCHEMA_SQL,
  HOME_ASSISTANT_SOURCE,
  VaultError,
  VaultStore,
  betterSqliteDb,
  parseHomeAssistantDeviceId,
  uuidv7,
} from '../src/index.js';

const HA_ID = '3f2a9c0d8b7e4f6a9c1d2e3f4a5b6c7d';

function makeStore() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(CURRENT_VAULT_SCHEMA_SQL);
  let clock = Date.parse('2026-12-01T00:00:00.000Z');
  return new VaultStore(betterSqliteDb(sqlite), {
    newId: () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n))),
    now: () => new Date((clock += 1000)).toISOString(),
  });
}

describe('parseHomeAssistantDeviceId', () => {
  it('reads an id, or the address of the device’s page', () => {
    expect(parseHomeAssistantDeviceId(HA_ID)).toBe(HA_ID);
    expect(parseHomeAssistantDeviceId(`  ${HA_ID.toUpperCase()} `)).toBe(HA_ID);
    expect(parseHomeAssistantDeviceId(`http://homeassistant.local:8123/config/devices/device/${HA_ID}`)).toBe(HA_ID);
    expect(parseHomeAssistantDeviceId(`https://ha.example.com/config/devices/device/${HA_ID}?tab=info`)).toBe(HA_ID);
  });

  it('refuses anything else, such as an entity id', () => {
    expect(parseHomeAssistantDeviceId('light.pantry')).toBeNull();
    expect(parseHomeAssistantDeviceId('')).toBeNull();
    expect(parseHomeAssistantDeviceId(`${HA_ID}0`)).toBeNull();
    expect(parseHomeAssistantDeviceId('http://homeassistant.local:8123/config/devices/dashboard')).toBeNull();
  });
});

describe('Linking a device to another system', () => {
  let store: VaultStore;
  beforeEach(() => {
    store = makeStore();
  });
  const link = { source: HOME_ASSISTANT_SOURCE, id: HA_ID };

  it('sets, replaces and forgets the link', () => {
    const device = store.createDevice({ name: 'Lamp', codes: [{ payload: '3497-011-2332' }] });
    expect(store.updateDevice(device.id, { external: link })).toMatchObject({
      externalSource: 'homeassistant',
      externalId: HA_ID,
    });
    // A source is matched in any case.
    expect(store.updateDevice(device.id, { external: { source: 'HomeAssistant', id: 'other' } })).toMatchObject({
      externalSource: 'homeassistant',
      externalId: 'other',
    });
    // Leaving it out keeps it.
    expect(store.updateDevice(device.id, { name: 'Desk lamp' }).externalId).toBe('other');
    expect(store.updateDevice(device.id, { external: null })).toMatchObject({ externalSource: null, externalId: null });
  });

  it('refuses a link another device has, naming it', () => {
    const first = store.createDevice({ codes: [{ payload: '3497-011-2332' }] });
    const second = store.createDevice({ codes: [{ payload: '1003-040-6858' }] });
    store.updateDevice(first.id, { external: link });
    // Saving the same link on the device that has it is fine.
    expect(store.updateDevice(first.id, { external: link }).externalId).toBe(HA_ID);

    let error: unknown;
    try {
      store.updateDevice(second.id, { external: link, name: 'Not saved' });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(VaultError);
    expect(error).toMatchObject({ code: 'EXTERNAL_ID_TAKEN', status: 409, details: { existingDeviceId: first.id } });
    expect(store.getDevice(second.id)).toMatchObject({ name: null, externalId: null });
  });
});
