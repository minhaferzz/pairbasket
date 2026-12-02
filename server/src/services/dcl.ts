import type Database from 'better-sqlite3';

export interface DclLookupResult {
  vendorName: string | null;
  productName: string | null;
  deviceType: string | null;
  source: 'cache' | 'live' | 'none';
}

const DCL_BASE = 'https://on.dcl.csa-iot.org';

const HOUR_MS = 60 * 60 * 1000;
/** A found vendor/product is re-checked monthly; names rarely change. */
export const DCL_HIT_TTL_MS = 30 * 24 * HOUR_MS;
/** An unknown VID/PID is re-checked daily: new products get listed over time. */
export const DCL_MISS_TTL_MS = 24 * HOUR_MS;
/** After a network failure, skip live lookups for a while instead of stalling every parse. */
export const DCL_UNREACHABLE_BACKOFF_MS = 5 * 60 * 1000;

const NONE: DclLookupResult = { vendorName: null, productName: null, deviceType: null, source: 'none' };

function isTestVendorId(vid: number): boolean {
  return vid >= 0xfff1 && vid <= 0xfff4;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface CacheRow {
  vendorName: string | null;
  productName: string | null;
  deviceType: string | null;
  fetchedAt: string;
}

/**
 * Looks up Vendor ID and Product ID via local SQLite cache and optional CSA DCL REST API.
 * Never transmits passcode or discriminator.
 *
 * Caching (MV-10):
 *  - hits are cached for DCL_HIT_TTL_MS, misses (DCL answered "not found") for
 *    DCL_MISS_TTL_MS, so an unknown product no longer costs two HTTP calls per parse;
 *  - a network failure is never cached as a miss, but starts a short in-memory backoff
 *    so an offline server answers instantly instead of waiting out the timeout each time;
 *  - when a refresh fails, the stale cached names are still returned;
 *  - concurrent lookups of the same VID/PID share one request.
 */
export class DclService {
  private unreachableUntil = 0;
  private readonly inFlight = new Map<string, Promise<DclLookupResult>>();

  constructor(
    private readonly sqlite: Database.Database,
    private enabled: boolean,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
    private readonly now: () => number = Date.now
  ) {}

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async lookup(vendorId?: number | null, productId?: number | null): Promise<DclLookupResult> {
    if (vendorId == null || productId == null) return NONE;

    if (isTestVendorId(vendorId)) {
      return {
        vendorName: `Matter Test Vendor (0x${vendorId.toString(16).toUpperCase()})`,
        productName: null,
        deviceType: null,
        source: 'cache',
      };
    }

    const cached = this.sqlite
      .prepare(
        `SELECT vendor_name AS vendorName, product_name AS productName, device_type AS deviceType,
                fetched_at AS fetchedAt
         FROM dcl_cache WHERE vendor_id = ? AND product_id = ?`
      )
      .get(vendorId, productId) as CacheRow | undefined;

    const fromCache = (row: CacheRow): DclLookupResult => ({
      vendorName: row.vendorName,
      productName: row.productName,
      deviceType: row.deviceType,
      source: 'cache',
    });

    if (cached) {
      const isMiss = !cached.vendorName && !cached.productName;
      const age = this.now() - Date.parse(cached.fetchedAt);
      if (age < (isMiss ? DCL_MISS_TTL_MS : DCL_HIT_TTL_MS)) return fromCache(cached);
    }

    if (!this.enabled || this.now() < this.unreachableUntil) {
      return cached ? fromCache(cached) : NONE;
    }

    const key = `${vendorId}:${productId}`;
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = this.fetchLive(vendorId, productId)
      .then((live) => {
        if (live === 'unreachable') {
          this.unreachableUntil = this.now() + DCL_UNREACHABLE_BACKOFF_MS;
          return cached ? fromCache(cached) : NONE;
        }
        // A definitive answer, found or not: cache it (an empty row is a miss).
        this.sqlite
          .prepare(
            `INSERT OR REPLACE INTO dcl_cache (vendor_id, product_id, vendor_name, product_name, device_type, fetched_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            vendorId,
            productId,
            live.vendorName,
            live.productName,
            live.deviceType,
            new Date(this.now()).toISOString()
          );
        return live.vendorName || live.productName ? { ...live, source: 'live' as const } : NONE;
      })
      .finally(() => this.inFlight.delete(key));

    this.inFlight.set(key, request);
    return request;
  }

  /**
   * One live DCL round trip. Returns 'unreachable' unless the DCL answered both requests
   * with a definitive status (2xx or 404); anything else (timeouts, DNS, 5xx, 429) says
   * nothing about whether the product exists and must not be cached as a miss.
   */
  private async fetchLive(
    vendorId: number,
    productId: number
  ): Promise<Omit<DclLookupResult, 'source'> | 'unreachable'> {
    const init = { signal: AbortSignal.timeout(3000), headers: { Accept: 'application/json' } };
    const [vendorRes, modelRes] = await Promise.allSettled([
      this.fetchImpl(`${DCL_BASE}/dcl/vendorinfo/vendors/${vendorId}`, init),
      this.fetchImpl(`${DCL_BASE}/dcl/model/models/${vendorId}/${productId}`, init),
    ]);

    const definitive = (r: PromiseSettledResult<Response>) =>
      r.status === 'fulfilled' && (r.value.ok || r.value.status === 404);
    if (!definitive(vendorRes) || !definitive(modelRes)) return 'unreachable';

    let vendorName: string | null = null;
    let productName: string | null = null;
    let deviceType: string | null = null;
    try {
      const vRes = (vendorRes as PromiseFulfilledResult<Response>).value;
      if (vRes.ok) {
        const data = (await vRes.json()) as {
          vendorInfo?: { vendorName?: string; companyLegalName?: string };
        };
        vendorName = data.vendorInfo?.vendorName || data.vendorInfo?.companyLegalName || null;
      }
      const mRes = (modelRes as PromiseFulfilledResult<Response>).value;
      if (mRes.ok) {
        const data = (await mRes.json()) as {
          model?: { productName?: string; partNumber?: string; deviceTypeId?: number };
        };
        productName = data.model?.productName || data.model?.partNumber || null;
        if (data.model?.deviceTypeId !== undefined) deviceType = String(data.model.deviceTypeId);
      }
    } catch {
      // A 2xx with an unreadable body is a DCL hiccup, not a "not found".
      return 'unreachable';
    }
    return { vendorName, productName, deviceType };
  }
}
