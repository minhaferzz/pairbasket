import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CURRENT_VAULT_SCHEMA_SQL,
  HOME_ASSISTANT_SOURCE,
  KEEP_LINK,
  VaultError,
  VaultStore,
  betterSqliteDb,
  externalLinkChange,
  externalSourceShortLabel,
  homeAssistantDashboardCard,
  homeAssistantDevicePage,
  shortExternalId,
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

describe('externalSourceShortLabel', () => {
  it('uses a common short name where there is one, else the whole name', () => {
    expect(externalSourceShortLabel(HOME_ASSISTANT_SOURCE)).toBe('HA');
    expect(externalSourceShortLabel('hubitat')).toBe('hubitat');
    expect(externalSourceShortLabel('')).toBe('an import');
  });
});

describe('Home Assistant links for web and phone', () => {
  it('opens a device’s page there', () => {
    expect(homeAssistantDevicePage('http://ha.local:8123', HA_ID)).toBe(
      `http://ha.local:8123/config/devices/device/${HA_ID}`
    );
  });

  it('makes a dashboard card titled with the device, brackets taken out', () => {
    expect(homeAssistantDashboardCard('http://pb.local', HA_ID, 'Lamp [desk]')).toBe(
      `type: markdown\ncontent: >-\n  [Lamp desk](http://pb.local/#device/homeassistant/${HA_ID})`
    );
    expect(homeAssistantDashboardCard('http://pb.local', HA_ID)).toContain('[Pairing codes]');
  });

  it('cuts a long id in the middle, keeping a short one whole', () => {
    expect(shortExternalId(HA_ID)).toBe(`${HA_ID.slice(0, 8)}…${HA_ID.slice(-8)}`);
    expect(shortExternalId('desk-lamp')).toBe('desk-lamp');
  });
});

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

  it('sets, replaces and forgets the link, leaving other systems’ ids', () => {
    const device = store.createDevice({ name: 'Lamp', codes: [{ payload: '3497-011-2332' }] });
    expect(store.updateDevice(device.id, { external: [link] }).external).toEqual([link]);
    // Another system's id joins it.
    expect(store.updateDevice(device.id, { external: [{ source: 'hubitat', id: '42' }] }).external).toEqual([
      link,
      { source: 'hubitat', id: '42' },
    ]);
    // A source is matched in any case, and replaces the id from that source.
    expect(store.updateDevice(device.id, { external: [{ source: 'HomeAssistant', id: 'other' }] }).external).toEqual([
      { source: 'homeassistant', id: 'other' },
      { source: 'hubitat', id: '42' },
    ]);
    // Leaving it out keeps them.
    expect(store.updateDevice(device.id, { name: 'Desk lamp' }).external).toHaveLength(2);
    expect(store.updateDevice(device.id, { external: [{ source: HOME_ASSISTANT_SOURCE, id: null }] }).external).toEqual(
      [{ source: 'hubitat', id: '42' }]
    );
  });

  it('keeps a device’s ids while it’s in Trash, and drops them when it’s deleted for good', () => {
    const device = store.createDevice({ codes: [{ payload: '3497-011-2332' }] });
    store.updateDevice(device.id, { external: [link] });
    store.softDelete([device.id]);
    expect(store.getDevice(device.id, { includeDeleted: true })!.external).toEqual([link]);
    store.purge({ ids: [device.id] });
    expect(store.db.all('SELECT * FROM device_external_ids')).toEqual([]);
  });

  it('refuses a link another device has, naming it', () => {
    const first = store.createDevice({ codes: [{ payload: '3497-011-2332' }] });
    const second = store.createDevice({ codes: [{ payload: '1003-040-6858' }] });
    store.updateDevice(first.id, { external: [link] });
    // Saving the same link on the device that has it is fine.
    expect(store.updateDevice(first.id, { external: [link] }).external).toEqual([link]);

    let error: unknown;
    try {
      store.updateDevice(second.id, { external: [link], name: 'Not saved' });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(VaultError);
    expect(error).toMatchObject({ code: 'EXTERNAL_ID_TAKEN', status: 409, details: { existingDeviceId: first.id } });
    expect(store.getDevice(second.id)).toMatchObject({ name: null, external: [] });
  });
});

describe('externalLinkChange', () => {
  it('sends only what changes: the Home Assistant link, and the other systems’ ids to forget', () => {
    expect(externalLinkChange(KEEP_LINK)).toEqual({});
    expect(externalLinkChange({ kind: 'link', text: '  ' })).toEqual({});
    expect(externalLinkChange({ kind: 'forget' })).toEqual({ external: [{ source: HOME_ASSISTANT_SOURCE, id: null }] });
    expect(externalLinkChange({ kind: 'link', text: HA_ID.toUpperCase() }, ['hubitat'])).toEqual({
      external: [
        { source: 'hubitat', id: null },
        { source: HOME_ASSISTANT_SOURCE, id: HA_ID },
      ],
    });
    expect(() => externalLinkChange({ kind: 'link', text: 'light.pantry' })).toThrow();
  });
});
