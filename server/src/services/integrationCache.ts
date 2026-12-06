import type Database from 'better-sqlite3';

/** How long the server serves its saved copy before reading the hub again (in the background). */
const DEFAULT_TTL_MS = 5 * 60_000;

export interface CachedIntegration<T> {
  payload: T;
  fetchedAt: string;
}

/**
 * Generic SQLite-backed cache for external smart-home integrations, with single-flight request
 * coalescing and optional stale-while-revalidate. Keeps dashboard reads and secondary clients fast
 * while live fetches happen on explicit refresh or when stale.
 */
export class IntegrationCache {
  private readonly inFlight = new Map<string, Promise<CachedIntegration<unknown>>>();
  private readonly generations = new Map<string, number>();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly now: () => number = Date.now
  ) {}

  private generationOf(integration: string): number {
    return this.generations.get(integration) ?? 0;
  }

  read<T>(integration: string): (CachedIntegration<T> & { ageMs: number }) | null {
    const row = this.sqlite
      .prepare('SELECT payload_json, fetched_at FROM integration_cache WHERE integration = ?')
      .get(integration) as { payload_json: string; fetched_at: string } | undefined;
    if (!row) return null;
    try {
      const payload = JSON.parse(row.payload_json) as T;
      const parsedAt = Date.parse(row.fetched_at);
      const ageMs = Number.isFinite(parsedAt) ? Math.max(0, this.now() - parsedAt) : Infinity;
      return { payload, fetchedAt: row.fetched_at, ageMs };
    } catch {
      return null;
    }
  }

  write<T>(integration: string, payload: T): CachedIntegration<T> {
    const fetchedAt = new Date(this.now()).toISOString();
    this.sqlite
      .prepare('INSERT OR REPLACE INTO integration_cache (integration, payload_json, fetched_at) VALUES (?, ?, ?)')
      .run(integration, JSON.stringify(payload), fetchedAt);
    return { payload, fetchedAt };
  }

  clear(integration: string): void {
    this.generations.set(integration, this.generationOf(integration) + 1);
    this.inFlight.delete(integration);
    this.sqlite.prepare('DELETE FROM integration_cache WHERE integration = ?').run(integration);
  }

  async getOrFetch<T>(
    integration: string,
    fetcher: () => Promise<T>,
    options: { refresh?: boolean; ttlMs?: number; staleWhileRevalidate?: boolean } = {}
  ): Promise<CachedIntegration<T>> {
    const { refresh = false, ttlMs = DEFAULT_TTL_MS, staleWhileRevalidate = true } = options;

    const runLive = (): Promise<CachedIntegration<T>> => {
      const existing = this.inFlight.get(integration);
      if (existing) return existing as Promise<CachedIntegration<T>>;
      const generation = this.generationOf(integration);
      const pending: Promise<CachedIntegration<T>> = (async () => {
        const payload = await fetcher();
        if (this.generationOf(integration) !== generation) {
          return { payload, fetchedAt: new Date(this.now()).toISOString() };
        }
        return this.write(integration, payload);
      })().finally(() => {
        if (this.inFlight.get(integration) === pending) {
          this.inFlight.delete(integration);
        }
      });
      this.inFlight.set(integration, pending);
      return pending;
    };

    if (!refresh) {
      const cached = this.read<T>(integration);
      if (cached) {
        if (cached.ageMs < ttlMs) return { payload: cached.payload, fetchedAt: cached.fetchedAt };
        if (staleWhileRevalidate) {
          void runLive().catch(() => undefined);
          return { payload: cached.payload, fetchedAt: cached.fetchedAt };
        }
      }
    }

    return runLive();
  }
}
