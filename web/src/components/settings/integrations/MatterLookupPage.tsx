import { Card } from '../../Card.js';
import { Switch } from '../../Switch.js';
import { useUpdateSettings } from '../../../lib/mutations.js';
import { useServerSettings } from '../../../lib/queries.js';
import type { Banner } from '../useBanner.js';

/**
 * Settings › Integrations › Matter device lookup: names new Matter devices from the CSA's
 * public device list (the DCL). A server setting: it applies to every browser and phone.
 */
export function MatterLookupPage({ banner }: { banner: Banner }) {
  const updateSettings = useUpdateSettings();
  const { data: settings } = useServerSettings();
  return (
    <Card className="divide-y divide-line">
      {settings && (
        <div className="flex items-center justify-between gap-6 p-4">
          <div className="min-w-0">
            <div className="text-sm font-medium">Look up maker and model</div>
            <div className="text-muted">For new Matter devices, from the CSA’s public product list.</div>
          </div>
          <Switch
            label="Look up maker and model"
            checked={settings.dclLookupEnabled}
            disabled={updateSettings.isPending}
            onChange={(checked) =>
              void banner.runAction('That setting couldn’t be saved', async () => {
                await updateSettings.mutateAsync({ dclLookupEnabled: checked });
              })
            }
          />
        </div>
      )}
      <p className="p-4 text-muted leading-relaxed">
        When you save a Matter code, PairBasket asks the CSA’s Distributed Compliance Ledger for the maker and model, so
        new devices come in named. Only the vendor and product ids are sent, never your codes. Devices you’ve already
        saved keep the names they have.
      </p>
    </Card>
  );
}
