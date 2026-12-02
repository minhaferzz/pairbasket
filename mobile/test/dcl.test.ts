import { beforeEach, describe, expect, it, vi } from 'vitest';

// The kv store is native; an in-memory map stands in for it.
const kv = new Map<string, string>();
vi.mock('expo-sqlite/kv-store', () => ({
  default: {
    getItem: async (k: string) => kv.get(k) ?? null,
    setItem: async (k: string, v: string) => void kv.set(k, v),
  },
}));

const { lookupDcl, resetDclBackoff } = await import('../src/lib/dcl');

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

/** Answers the vendor and model requests; counts calls. */
function dcl(vendor: Response | Error, model: Response | Error) {
  const fetchImpl = vi.fn(async (url: string) => {
    const answer = url.includes('/vendorinfo/') ? vendor : model;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return fetchImpl;
}

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  kv.clear();
  resetDclBackoff();
});

describe('lookupDcl', () => {
  it('reads the vendor and product names, sending only the two numbers', async () => {
    const fetchImpl = dcl(
      json(200, { vendorInfo: { vendorName: 'Acme' } }),
      json(200, { model: { productName: 'Bulb' } }),
    );
    expect(await lookupDcl(4447, 32769, fetchImpl, 0)).toEqual({ vendorName: 'Acme', productName: 'Bulb' });
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
      'https://on.dcl.csa-iot.org/dcl/vendorinfo/vendors/4447',
      'https://on.dcl.csa-iot.org/dcl/model/models/4447/32769',
    ]);
  });

  it('caches a hit for 30 days and a miss for a day', async () => {
    const hit = dcl(json(200, { vendorInfo: { vendorName: 'Acme' } }), json(404, {}));
    await lookupDcl(1, 2, hit, 0);
    await lookupDcl(1, 2, hit, 29 * DAY);
    expect(hit).toHaveBeenCalledTimes(2);
    await lookupDcl(1, 2, hit, 31 * DAY);
    expect(hit).toHaveBeenCalledTimes(4);

    const miss = dcl(json(404, {}), json(404, {}));
    expect(await lookupDcl(3, 4, miss, 0)).toEqual({ vendorName: null, productName: null });
    await lookupDcl(3, 4, miss, DAY / 2);
    expect(miss).toHaveBeenCalledTimes(2);
    await lookupDcl(3, 4, miss, 2 * DAY);
    expect(miss).toHaveBeenCalledTimes(4);
  });

  it('never caches a failure as "not found", and backs off after one', async () => {
    const down = dcl(new TypeError('Network request failed'), json(503, {}));
    expect(await lookupDcl(5, 6, down, 0)).toEqual({ vendorName: null, productName: null });
    expect(kv.size).toBe(0);
    // Within the backoff, no request at all.
    await lookupDcl(5, 6, down, 60_000);
    expect(down).toHaveBeenCalledTimes(2);
    const up = dcl(json(200, { vendorInfo: { vendorName: 'Acme' } }), json(404, {}));
    expect(await lookupDcl(5, 6, up, 10 * 60_000)).toMatchObject({ vendorName: 'Acme' });
  });

  it('names Matter test vendors without asking', async () => {
    const fetchImpl = dcl(json(500, {}), json(500, {}));
    expect((await lookupDcl(0xfff1, 1, fetchImpl, 0)).vendorName).toBe('Matter Test Vendor (0xFFF1)');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
