import type { ThemePreference } from '../../hooks/useTheme.js';
import { Card } from '../Card.js';
import { Segmented } from '../Segmented.js';

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Settings › General: the theme, kept in this browser. (The maker and model lookup is in Integrations.) */
export function GeneralSection({
  theme,
  onThemeChange,
}: {
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
}) {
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
    </Card>
  );
}
