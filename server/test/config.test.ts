import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

/** Loads with only these variables set (nothing from the real environment). */
const load = (env: Record<string, string>) => loadConfig({ dataDir: '/tmp/pb-config-test' }, env);
const problemsOf = (env: Record<string, string>) => {
  try {
    load(env);
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
  return [];
};

describe('loadConfig', () => {
  it('uses the defaults when nothing is set', () => {
    expect(load({})).toMatchObject({
      port: 3000,
      authMode: 'none',
      autoBackupRetention: 14,
      trashRetentionDays: 30,
      syncTombstoneMax: 50000,
      autoJsonMirror: true,
      autoBackupCron: '0 3 * * *',
    });
  });

  it('reads valid values, in any case and with spaces around them', () => {
    const config = load({
      AUTH_MODE: ' ApiKey ',
      PORT: '8484',
      AUTO_BACKUP_RETENTION: '7',
      AUTO_JSON_MIRROR: 'off',
      DCL_LOOKUP_ENABLED: 'Yes',
      TRUSTED_PROXY_IPS: '10.0.0.1, 172.16.0.0/12 192.168.1.2',
    });
    expect(config).toMatchObject({
      authMode: 'apikey',
      port: 8484,
      autoBackupRetention: 7,
      autoJsonMirror: false,
      dclLookupEnabled: true,
    });
    expect(config.trustedProxyIps).toEqual(['10.0.0.1', '172.16.0.0/12', '192.168.1.2']);
  });

  it('refuses a misspelt AUTH_MODE rather than leaving the vault open', () => {
    expect(() => load({ AUTH_MODE: 'api_key' })).toThrow(ConfigError);
    expect(problemsOf({ AUTH_MODE: 'token' })).toEqual([expect.stringContaining('AUTH_MODE=token')]);
  });

  it('refuses numbers that aren’t whole, positive or in range', () => {
    const problems = problemsOf({
      PORT: '80a',
      HTTPS_PORT: '70000',
      AUTO_BACKUP_RETENTION: 'abc',
      TRASH_RETENTION_DAYS: '0',
      SYNC_TOMBSTONE_MAX: '50',
    });
    expect(problems).toHaveLength(5);
    expect(problems.join('\n')).toMatch(/AUTO_BACKUP_RETENTION=abc/);
  });

  it('refuses a yes/no setting it can’t read, a bad cron schedule, and junk frame origins', () => {
    const problems = problemsOf({
      AUTO_JSON_MIRROR: 'flase',
      AUTO_BACKUP_CRON: 'every night',
      FRAME_ANCESTORS: 'https://ha.local:8123, *, script-src',
    });
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).toMatch(/AUTO_JSON_MIRROR=flase/);
    expect(problems.join('\n')).toMatch(/every night/);
    expect(problems.join('\n')).toContain('*, script-src');
  });

  it('refuses a TRUSTED_PROXY_IPS entry that isn’t an address or range, rather than trusting everyone', () => {
    const problems = problemsOf({
      TRUSTED_PROXY_IPS: '10.0.0.1/, 172.16.0.0/12, 10.0.0.0/33, fd00::1, proxy.lan, 1.2.3.4/8/8',
    });
    expect(problems).toHaveLength(4);
    for (const bad of ['10.0.0.1/', '10.0.0.0/33', 'proxy.lan', '1.2.3.4/8/8'])
      expect(problems.join('\n')).toContain(`"${bad}"`);
  });

  it('refuses an API_KEY short enough to guess', () => {
    const problems = problemsOf({ API_KEY: 'hunter2' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/API_KEY is 7 characters; it needs at least 20/);
    // Long enough, and not set at all, are both fine.
    expect(problemsOf({ API_KEY: 'pb_' + 'x'.repeat(17) })).toEqual([]);
    expect(problemsOf({})).toEqual([]);
  });

  it('lists every problem at once', () => {
    const err = (() => {
      try {
        load({ AUTH_MODE: 'x', PORT: 'y' });
      } catch (e) {
        return e as ConfigError;
      }
    })();
    expect(err?.message).toMatch(/AUTH_MODE=x[\s\S]*PORT=y/);
  });

  it('lets explicit overrides win over the environment', () => {
    expect(
      loadConfig({ dataDir: '/tmp/x', authMode: 'apikey', port: 1 }, { AUTH_MODE: 'bogus', PORT: 'bogus' })
    ).toMatchObject({
      authMode: 'apikey',
      port: 1,
    });
  });
});
