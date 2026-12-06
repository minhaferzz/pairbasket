import { describe, expect, it } from 'vitest';

import { parseSettingsHash, settingsHash } from '../src/lib/settingsRoute.js';

describe('Settings address', () => {
  it('reads #settings and #settings/<section>', () => {
    expect(parseSettingsHash('#settings')).toEqual({ section: null });
    expect(parseSettingsHash('#settings/')).toEqual({ section: null });
    expect(parseSettingsHash('#settings/trash')).toEqual({ section: 'trash' });
    // An unknown section still opens Settings, at the list.
    expect(parseSettingsHash('#settings/nope')).toEqual({ section: null });
    expect(parseSettingsHash('#settings/nope/page')).toEqual({ section: null });
  });

  it('reads a page within a section', () => {
    expect(parseSettingsHash('#settings/integrations/zwave-js-ui')).toEqual({
      section: 'integrations',
      page: 'zwave-js-ui',
    });
    expect(parseSettingsHash('#settings/integrations/home-assistant/sync')).toEqual({
      section: 'integrations',
      page: 'home-assistant',
      subpage: 'sync',
    });
    expect(parseSettingsHash('#settings/integrations/')).toEqual({ section: 'integrations' });
  });

  it('treats anything else as the vault', () => {
    expect(parseSettingsHash('')).toBeNull();
    expect(parseSettingsHash('#settingsx')).toBeNull();
    expect(parseSettingsHash('#other')).toBeNull();
  });

  it('writes the address back', () => {
    expect(settingsHash(null)).toBe('');
    expect(settingsHash({ section: null })).toBe('#settings');
    expect(settingsHash({ section: 'backups' })).toBe('#settings/backups');
    expect(settingsHash({ section: 'integrations', page: 'zwave-js-ui' })).toBe('#settings/integrations/zwave-js-ui');
    expect(settingsHash({ section: 'integrations', page: 'home-assistant', subpage: 'sync' })).toBe(
      '#settings/integrations/home-assistant/sync'
    );
  });
});
