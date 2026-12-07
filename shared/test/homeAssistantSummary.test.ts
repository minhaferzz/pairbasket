import { describe, expect, it } from 'vitest';
import {
  HOME_ASSISTANT_SOURCE,
  homeAssistantSummary,
  homeAssistantSummaryParts,
  type HomeAssistantDevice,
  type MatchableDevice,
} from '../src/index.js';

const ha = (id: string, extra: Partial<HomeAssistantDevice> = {}): HomeAssistantDevice => ({
  id,
  name: null,
  manufacturer: null,
  model: null,
  serialNumber: null,
  area: null,
  integration: null,
  ...extra,
});
const device = (id: string, extra: Partial<MatchableDevice> = {}): MatchableDevice => ({
  id,
  name: null,
  manufacturer: null,
  model: null,
  serialNumber: null,
  areaId: null,
  external: [],
  ...extra,
});
const linkedTo = (haId: string) => [{ source: HOME_ASSISTANT_SOURCE, id: haId }];

describe('homeAssistantSummary', () => {
  const A = 'a'.repeat(32);
  const B = 'b'.repeat(32);
  const C = 'c'.repeat(32);
  const GONE = 'e'.repeat(32);

  it('counts only local links when Home Assistant’s devices aren’t read', () => {
    expect(homeAssistantSummary([device('1', { external: linkedTo(A) }), device('2')], null, [], new Set())).toEqual({
      total: 2,
      linked: 1,
      suggested: null,
      zwaveCodes: null,
      needsRepair: null,
    });
  });

  it('counts clear matches, unclaimed Z-Wave codes and links to devices that are gone, leaving out ignored ones', () => {
    const devices = [
      device('1', { external: linkedTo(A) }),
      device('2', { external: linkedTo(GONE) }),
      device('3', { serialNumber: 'SN-12345' }),
    ];
    const haDevices = [
      ha(A, { zwaveDsk: '11111-22222-33333-44444-55555-66666-77777-88888' }),
      ha(B, { serialNumber: 'SN-12345' }),
      ha(C, { zwaveDsk: '12345-22222-33333-44444-55555-66666-77777-88888' }),
    ];
    expect(homeAssistantSummary(devices, haDevices, [], new Set())).toEqual({
      total: 3,
      linked: 2,
      suggested: 1,
      zwaveCodes: 1,
      needsRepair: 1,
    });
    // Set aside on the matching screen: no suggestion or code from them.
    expect(homeAssistantSummary(devices, haDevices, [], new Set([B, C]))).toMatchObject({
      suggested: 0,
      zwaveCodes: 0,
    });
  });
});

describe('homeAssistantSummaryParts', () => {
  it('says what stands and what needs doing', () => {
    expect(homeAssistantSummaryParts({ total: 63, linked: 38, suggested: 20, zwaveCodes: 1, needsRepair: 2 })).toEqual({
      text: '38 of 63 devices linked · 20 suggested · 1 Z-Wave code',
      attention: '2 need repair',
      hasAction: true,
    });
    // Short, for one line on a phone.
    expect(
      homeAssistantSummaryParts(
        { total: 63, linked: 38, suggested: 20, zwaveCodes: 1, needsRepair: 1 },
        { compact: true }
      )
    ).toEqual({ text: '38 of 63 linked · 20 suggested · 1 Z-Wave', attention: '1 needs repair', hasAction: true });
    expect(homeAssistantSummaryParts({ total: 2, linked: 2, suggested: 0, zwaveCodes: 0, needsRepair: 0 })).toEqual({
      text: '2 of 2 devices linked',
      attention: null,
      hasAction: false,
    });
    expect(
      homeAssistantSummaryParts({ total: 0, linked: 0, suggested: null, zwaveCodes: null, needsRepair: null }).text
    ).toBe('Connected');
  });
});
