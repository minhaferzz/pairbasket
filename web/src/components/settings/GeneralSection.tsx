import { useQueryClient } from '@tanstack/react-query';
import type { ThemePreference } from '../../hooks/useTheme.js';
import { api } from '../../lib/api.js';
import { Card } from '../Card.js';
import { Segmented } from '../Segmented.js';
import { Switch } from '../Switch.js';
import type { Banner } from './useBanner.js';
import { keys, useServerSettings } from '../../lib/queries.js';

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Settings › General: the theme (kept in this browser) and the maker and model lookup (the server's). */
export function GeneralSection({
  theme,
  onThemeChange,
  banner,
}: {
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  banner: Banner;
}) {
  const queryClient = useQueryClient();
  const { data: settings } = useServerSettings();
  return (
    // One list of settings, each a label on the left and its control on the right.
    <Card className="divide-y divide-line">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4">
        <div className="min-w-0">
          <div className="text-sm font-medium">Theme</div>
          <div className="text-muted">System follows your device’s light or dark setting.</div>
        </div>
        <Segmented
          kind="radio"
          label="Theme"
          className="inline-grid grid-cols-3"
          optionClassName="px-3.5 py-1.5"
          value={theme}
          onChange={onThemeChange}
          options={THEMES}
        />
      </div>

      {settings && (
        <div className="flex items-center justify-between gap-6 p-4">
          <div className="min-w-0">
            <div className="text-sm font-medium">Look up maker and model</div>
            <div className="text-muted">
              For new Matter devices, from the CSA’s public product list. Only the product IDs are sent.
            </div>
          </div>
          <Switch
            label="Look up maker and model"
            checked={settings.dclLookupEnabled}
            onChange={(checked) =>
              void banner.runAction('That setting couldn’t be saved', async () => {
                queryClient.setQueryData(keys.settings, await api.updateSettings({ dclLookupEnabled: checked }));
              })
            }
          />
        </div>
      )}
    </Card>
  );
}
