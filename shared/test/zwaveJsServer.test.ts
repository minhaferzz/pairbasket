import { describe, expect, it } from 'vitest';
import {
  SettingsResponseSchema,
  ZWaveJsServerConnectionSchema,
  ZWaveJsServerEntriesRequestSchema,
  normalizeZWaveJsServerUrl,
  zwaveJsServerSummaryParts,
} from '../src/index.js';

describe('normalizeZWaveJsServerUrl', () => {
  it.each([
    ['ws://192.168.1.10:3000', 'ws://192.168.1.10:3000'],
    ['  ws://192.168.1.10:3000/  ', 'ws://192.168.1.10:3000'],
    ['wss://zwave.example.com', 'wss://zwave.example.com'],
    ['wss://zwave.example.com:8443/path?x=1', 'wss://zwave.example.com:8443'],
    ['http://zwave.local:3000', 'ws://zwave.local:3000'],
    ['https://zwave.example.com', 'wss://zwave.example.com'],
    ['https://zwave.example.com:443', 'wss://zwave.example.com:443'],
    ['192.168.1.10:3001', 'ws://192.168.1.10:3001'],
    ['192.168.1.10', 'ws://192.168.1.10:3000'],
    ['zwave-js-ui', 'ws://zwave-js-ui:3000'],
    ['ws://zwave.local', 'ws://zwave.local:3000'],
    // A port written out stays, even the scheme's own.
    ['ws://zwave.local:80', 'ws://zwave.local:80'],
    ['http://zwave.local:80', 'ws://zwave.local:80'],
    ['[::1]:3000', 'ws://[::1]:3000'],
    ['ws://[fd00::5]', 'ws://[fd00::5]:3000'],
    ['WS://ZWave.Local:3000', 'ws://zwave.local:3000'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeZWaveJsServerUrl(input)).toBe(expected);
  });

  it.each([
    '',
    '   ',
    'ftp://zwave.local',
    'mqtt://broker:1883',
    'ws://user:pass@zwave.local:3000',
    'ws://',
    'not a url',
  ])('refuses %j', (input) => {
    expect(normalizeZWaveJsServerUrl(input)).toBeNull();
  });
});

describe('Z-Wave JS server schemas', () => {
  it('takes any address the normalizer does, and refuses the rest', () => {
    expect(ZWaveJsServerConnectionSchema.safeParse({ url: '192.168.1.10' }).success).toBe(true);
    expect(ZWaveJsServerConnectionSchema.safeParse({ url: 'ftp://x' }).success).toBe(false);
    expect(ZWaveJsServerConnectionSchema.safeParse({}).success).toBe(false);
    expect(ZWaveJsServerEntriesRequestSchema.parse({})).toEqual({});
  });

  it('defaults the settings answer from an older server to no address', () => {
    const settings = SettingsResponseSchema.parse({
      authMode: 'none',
      autoJsonMirror: false,
      mirrorLastSyncedAt: null,
      mirrorExists: false,
      dclLookupEnabled: false,
      autoBackupCron: '',
      autoBackupRetention: 7,
      hasApiKey: false,
    });
    expect(settings.zwaveJsServer).toEqual({ url: null });
  });
});

describe('zwaveJsServerSummaryParts', () => {
  it('formats new entries and problems for both web and compact phone strips', () => {
    expect(zwaveJsServerSummaryParts({ newEntries: 0, problem: null })).toEqual({
      text: null,
      attention: null,
      hasRow: false,
    });
    expect(zwaveJsServerSummaryParts({ newEntries: 2, problem: null })).toEqual({
      text: '2 new SmartStart entries',
      attention: null,
      hasRow: true,
    });
    expect(zwaveJsServerSummaryParts({ newEntries: 2, problem: null }, { compact: true })).toEqual({
      text: '2 new SmartStart',
      attention: null,
      hasRow: true,
    });
    expect(
      zwaveJsServerSummaryParts({ newEntries: null, problem: { code: 'ZWJS_UNREACHABLE', message: 'offline' } })
    ).toEqual({
      text: null,
      attention: 'Can’t reach the WS Server',
      hasRow: true,
    });
  });
});
