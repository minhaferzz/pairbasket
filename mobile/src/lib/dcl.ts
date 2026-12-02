import Storage from 'expo-sqlite/kv-store';

/**
 * Maker and model for a Matter device from the CSA's public product list (the DCL), as the
 * server does it, for when the vault is on the phone. Only the vendor and product numbers are
 * sent, never a code.
 */
export interface DclNames {
  vendorName: string | null;
  productName: string | null;
}

const DCL_BASE = 'https://on.dcl.csa-iot.org';
const HOUR_MS = 60 * 60 * 1000;
/** A found product is checked again monthly; an unknown one daily, as new products get listed. */
const HIT_TTL_MS = 30 * 24 * HOUR_MS;
const MISS_TTL_MS = 24 * HOUR_MS;
/** After a failed request, don't try again for a while, so saving offline never waits on it. */
const BACKOFF_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 3000;

const NONE: DclNames = { vendorName: null, productName: null };
let unreachableUntil = 0;

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface Cached extends DclNames {
  fetchedAt: number;
}

const cacheKey = (vendorId: number, productId: number) => `dcl.${vendorId}.${productId}`;

async function readCache(key: string): Promise<Cached | null> {
  try {
    const raw = await Storage.getItem(key);
    return raw ? (JSON.parse(raw) as Cached) : null;
  } catch {
    return null;
  }
}

/** Matter's test vendor ids, which the DCL doesn't list. */
const isTestVendor = (vendorId: number) => vendorId >= 0xfff1 && vendorId <= 0xfff4;

export async function lookupDcl(
  vendorId: number,
  productId: number,
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
  now = Date.now(),
): Promise<DclNames> {
  if (isTestVendor(vendorId)) {
    return { vendorName: `Matter Test Vendor (0x${vendorId.toString(16).toUpperCase()})`, productName: null };
  }
  const key = cacheKey(vendorId, productId);
  const cached = await readCache(key);
  const cachedNames = cached ? { vendorName: cached.vendorName, productName: cached.productName } : NONE;
  if (cached) {
    const miss = !cached.vendorName && !cached.productName;
    if (now - cached.fetchedAt < (miss ? MISS_TTL_MS : HIT_TTL_MS)) return cachedNames;
  }
  if (now < unreachableUntil) return cachedNames;

  const live = await fetchLive(vendorId, productId, fetchImpl);
  if (live === 'unreachable') {
    unreachableUntil = now + BACKOFF_MS;
    return cachedNames;
  }
  // A definite answer, found or not: remember it (both names empty is a miss).
  await Storage.setItem(key, JSON.stringify({ ...live, fetchedAt: now } satisfies Cached)).catch(() => undefined);
  return live;
}

/**
 * One round trip. 'unreachable' unless the DCL answered both requests with 2xx or 404:
 * a timeout or a 5xx says nothing about whether the product exists.
 */
async function fetchLive(vendorId: number, productId: number, fetchImpl: FetchLike): Promise<DclNames | 'unreachable'> {
  // AbortController and a timer, as elsewhere in the app (AbortSignal.timeout isn't everywhere).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const init = { signal: controller.signal, headers: { Accept: 'application/json' } };
  const [vendorRes, modelRes] = await Promise.allSettled([
    fetchImpl(`${DCL_BASE}/dcl/vendorinfo/vendors/${vendorId}`, init),
    fetchImpl(`${DCL_BASE}/dcl/model/models/${vendorId}/${productId}`, init),
  ]).finally(() => clearTimeout(timer));
  const definite = (r: PromiseSettledResult<Response>): r is PromiseFulfilledResult<Response> =>
    r.status === 'fulfilled' && (r.value.ok || r.value.status === 404);
  if (!definite(vendorRes) || !definite(modelRes)) return 'unreachable';
  try {
    let vendorName: string | null = null;
    let productName: string | null = null;
    if (vendorRes.value.ok) {
      const data = (await vendorRes.value.json()) as {
        vendorInfo?: { vendorName?: string; companyLegalName?: string };
      };
      vendorName = data.vendorInfo?.vendorName || data.vendorInfo?.companyLegalName || null;
    }
    if (modelRes.value.ok) {
      const data = (await modelRes.value.json()) as { model?: { productName?: string; partNumber?: string } };
      productName = data.model?.productName || data.model?.partNumber || null;
    }
    return { vendorName, productName };
  } catch {
    // A 2xx with an unreadable body is a hiccup, not a "not found".
    return 'unreachable';
  }
}

/** For tests: forget a failed request's backoff. */
export function resetDclBackoff(): void {
  unreachableUntil = 0;
}
