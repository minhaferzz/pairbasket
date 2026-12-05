import { useServerSettings } from '../../../lib/queries.js';
import { SettingsGroup } from '../SettingsGroup.js';

/**
 * Settings › Integrations › Home Assistant: showing PairBasket on a dashboard in a frame,
 * which the server allows only for the sites in FRAME_ANCESTORS.
 */
export function HomeAssistantPage() {
  const { data: settings = null } = useServerSettings();
  const sites = settings?.frameAncestors ?? [];
  return (
    <SettingsGroup title={sites.length ? 'On' : 'Off'}>
      {sites.length ? (
        <>
          <p className="text-soft">PairBasket can be shown in a frame on:</p>
          <ul className="list-disc pl-5 space-y-0.5">
            {sites.map((site) => (
              <li key={site} className="font-mono">
                {site}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-soft">PairBasket can’t be shown in a frame on another site yet.</p>
      )}
      <p className="text-muted leading-relaxed">
        To show it on a dashboard, set FRAME_ANCESTORS on the container to your Home Assistant address, such as{' '}
        <span className="font-mono">http://homeassistant.local:8123</span>, then add a Webpage card that points at
        PairBasket.
      </p>
    </SettingsGroup>
  );
}
