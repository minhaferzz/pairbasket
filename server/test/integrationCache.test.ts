import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { IntegrationCache } from '../src/services/integrationCache.js';

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE integration_cache (
      integration TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );
  `);
  return db;
}

describe('IntegrationCache', () => {
  const dbs: Database.Database[] = [];
  afterEach(() => {
    while (dbs.length) dbs.pop()!.close();
  });

  it('does not write stale in-flight data back after clear() and starts a fresh fetch for subsequent callers', async () => {
    const db = createDb();
    dbs.push(db);
    let clock = 1_700_000_000_000;
    const cache = new IntegrationCache(db, () => clock);

    let resolveOld!: (value: { source: string }) => void;
    const oldFetch = cache.getOrFetch(
      'home-assistant',
      () =>
        new Promise<{ source: string }>((resolve) => {
          resolveOld = resolve;
        })
    );

    // Clear while the old fetch is still in flight (e.g., user disconnected or changed URL).
    cache.clear('home-assistant');

    // A new caller after clear() must NOT coalesce onto the old in-flight fetch.
    clock += 1000;
    const newFetch = cache.getOrFetch('home-assistant', async () => ({ source: 'new-ha' }));
    expect((await newFetch).payload).toEqual({ source: 'new-ha' });

    // Even when the old fetch eventually resolves, it must not overwrite the cache.
    resolveOld({ source: 'old-ha' });
    await oldFetch;
    expect(cache.read<{ source: string }>('home-assistant')?.payload).toEqual({ source: 'new-ha' });

    // Clearing again while another fetch is in flight leaves the cache empty after it settles.
    let resolveStale!: (value: { source: string }) => void;
    const staleFetch = cache.getOrFetch(
      'home-assistant',
      () =>
        new Promise<{ source: string }>((resolve) => {
          resolveStale = resolve;
        }),
      { refresh: true }
    );
    cache.clear('home-assistant');
    resolveStale({ source: 'stale-ha' });
    await staleFetch;
    expect(cache.read('home-assistant')).toBeNull();
  });
});
