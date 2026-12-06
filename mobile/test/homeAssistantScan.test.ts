import {
  CURRENT_VAULT_SCHEMA_SQL,
  VaultError,
  VaultStore,
  appScanLink,
  betterSqliteDb,
  readAppScanRequest,
  uuidv7,
} from '@pairbasket/shared';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { areaIdNamed, homeAssistantLink, linkFailedMessage, newDeviceParams } from '../src/lib/homeAssistantScan';

const HA_ID = '3f2a9c0d8b7e4f6a9c1d2e3f4a5b6c7d';
const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const code = { payload: CHIP_QR, protocol: 'matter', suggestedName: 'Smart Plug Mini', manufacturer: 'Acme' };

/** A link from the web app, read the way Expo Router hands its parameters to the Scan tab. */
const requestFrom = (link: string) =>
  readAppScanRequest(Object.fromEntries(new URL(link.replace('pairbasket://', 'https://x/')).searchParams));

describe('newDeviceParams', () => {
  it('without a request, is what Save device always sent', () => {
    expect(newDeviceParams(code, null, null)).toEqual({
      payload: CHIP_QR,
      protocol: 'matter',
      name: 'Smart Plug Mini',
      manufacturer: 'Acme',
    });
  });

  it('carries the Home Assistant device, its name over the sticker’s, and its model and area', () => {
    const request = requestFrom(
      appScanLink({ haDeviceId: HA_ID, name: 'Kettle plug', manufacturer: null, model: 'P1', area: 'Kitchen' })
    );
    expect(newDeviceParams(code, request, 'file:///photo.jpg')).toEqual({
      payload: CHIP_QR,
      protocol: 'matter',
      name: 'Kettle plug',
      manufacturer: 'Acme',
      ha: HA_ID,
      model: 'P1',
      area: 'Kitchen',
      photo: 'file:///photo.jpg',
    });
  });
});

describe('areaIdNamed', () => {
  const areas = [
    { id: 'a1', name: 'Kitchen' },
    { id: 'a2', name: 'Living Room ' },
  ];
  it('matches by name in any case, or none', () => {
    expect(areaIdNamed(areas, 'living room')).toBe('a2');
    expect(areaIdNamed(areas, 'Garage')).toBeNull();
    expect(areaIdNamed(areas, undefined)).toBeNull();
  });
});

describe('linking the saved device', () => {
  const makeStore = () => {
    const sqlite = new Database(':memory:');
    sqlite.pragma('foreign_keys = ON');
    sqlite.exec(CURRENT_VAULT_SCHEMA_SQL);
    return new VaultStore(betterSqliteDb(sqlite), {
      newId: () => uuidv7((n) => new Uint8Array(crypto.randomBytes(n))),
    });
  };

  it('links it, and says so plainly when another device has that Home Assistant device', () => {
    const store = makeStore();
    const first = store.createDevice({ name: 'First', codes: [{ payload: CHIP_QR }] });
    store.updateDevice(first.id, homeAssistantLink(HA_ID));
    expect(store.getDevice(first.id)!.external).toEqual([{ source: 'homeassistant', id: HA_ID }]);

    const second = store.createDevice({ name: 'Second', codes: [{ payload: '482-91-357', protocol: 'homekit' }] });
    let error: unknown;
    try {
      store.updateDevice(second.id, homeAssistantLink(HA_ID));
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(VaultError);
    expect(linkFailedMessage(error)).toBe('Another device here is already linked to that Home Assistant device.');
    expect(linkFailedMessage(new Error('Disk full'))).toBe('Disk full');
  });
});
