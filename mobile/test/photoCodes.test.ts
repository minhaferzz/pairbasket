import { encodeHomeKitQr } from '@mattervault/shared';
import { describe, expect, it } from 'vitest';

import { pairingCodesIn } from '../src/lib/photoCodes';

// The CSA test vector: manual code 3497-011-2332.
const MATTER = 'MT:Y.K9042C00KA0648G00';
const HOMEKIT = encodeHomeKitQr({ setupCode: '482-91-357', setupId: 'AB12', category: 7 });

describe('pairing codes in a photo', () => {
  it('keeps pairing codes and drops other QR codes, such as a product page', () => {
    expect(pairingCodesIn(['https://example.com/manual', MATTER])).toEqual([
      { payload: MATTER, protocol: 'matter', manualCode: '3497-011-2332' },
    ]);
  });

  it('lists a box’s Matter and HomeKit codes once each, in photo order', () => {
    const codes = pairingCodesIn([HOMEKIT, MATTER, ` ${MATTER} `, HOMEKIT]);
    expect(codes.map((c) => c.protocol)).toEqual(['homekit', 'matter']);
    expect(codes[0]!.manualCode).toBe('482-91-357');
  });

  it('finds nothing in a photo without a pairing code', () => {
    expect(pairingCodesIn([])).toEqual([]);
    expect(pairingCodesIn(['{"serverUrl":"http://x","apiKey":"k"}', ''])).toEqual([]);
  });
});
