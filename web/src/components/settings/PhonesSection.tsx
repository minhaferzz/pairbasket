import type { PhoneKey } from '@pairbasket/shared';
import { Smartphone } from 'lucide-react';
import { usePairing } from '../../hooks/usePairing.js';
import { connectLink, isPhoneBrowser } from '../../lib/connectLink.js';
import { Button, buttonClass } from '../Button.js';
import { Panel } from '../Card.js';
import { useConfirm } from '../Confirm.js';
import { CopyField } from '../CopyField.js';
import { QrDisplay } from '../QrDisplay.js';
import type { Banner } from './useBanner.js';
import { useDisconnectPhone } from '../../lib/mutations.js';
import { usePhoneKeys } from '../../lib/queries.js';

/**
 * Settings › Phones: the phones with a key of their own, Connect a phone (a one-time QR, or on
 * a phone itself a link that opens the app), and Disconnect.
 */
export function PhonesSection({ banner }: { banner: Banner }) {
  const confirm = useConfirm();
  // None for a server from before phone keys (its list fails).
  const phonesQuery = usePhoneKeys();
  const phones = phonesQuery.data ?? null;
  const disconnectPhone = useDisconnectPhone();
  const pairing = usePairing({ onConnected: (name) => banner.setMessage(`${name} is connected.`) });
  const origin = window.location.origin;
  const qr = pairing.code ? JSON.stringify({ serverUrl: origin, apiKey: pairing.code }) : null;
  // On a phone, the QR can't be scanned by the phone showing it: the app opens from a link instead.
  const link = pairing.code ? connectLink(origin, pairing.code) : null;

  const disconnect = async (phone: PhoneKey) => {
    const confirmed = await confirm({
      title: `Disconnect ${phone.name}?`,
      message: 'It stops syncing until it’s connected again. Its codes stay on the phone.',
      confirmLabel: 'Disconnect',
      destructive: true,
    });
    if (!confirmed) return;
    void banner.runAction('Could not disconnect the phone', async () => {
      await disconnectPhone.mutateAsync(phone.id);
      banner.setMessage(`${phone.name} was disconnected.`);
    });
  };

  return (
    <div className="space-y-4 text-xs">
      <Panel className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-56">
            <div className="font-semibold text-sm flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-brand-500" />
              Your phones
            </div>
            <div className="text-muted">
              To add one, click <strong>Connect a phone</strong> and scan the QR in the app, under Settings › Connect a
              server.
            </div>
          </div>
          {!pairing.code && (
            <Button
              onClick={() => void banner.runAction('Could not make a QR', pairing.start)}
              disabled={pairing.starting}
              variant="primary"
              size="sm"
              className="shrink-0">
              <Smartphone className="w-3.5 h-3.5" />
              <span>Connect a phone</span>
            </Button>
          )}
        </div>

        {pairing.expired && !pairing.code && (
          <div className="text-amber-700 dark:text-amber-400">
            That QR expired. Click <strong>Connect a phone</strong> for a new one.
          </div>
        )}

        {pairing.code && qr && (
          <div className="space-y-2.5">
            {isPhoneBrowser() && link && (
              <div className="space-y-1.5">
                <a href={link} className={buttonClass({ variant: 'primary', size: 'lg', block: true })}>
                  <Smartphone className="w-4 h-4" />
                  <span>Open in the PairBasket app</span>
                </a>
                <div className="text-muted text-center">
                  On this phone, with the app installed. Or scan the QR from another phone.
                </div>
              </div>
            )}
            <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col items-center gap-2 text-slate-900">
              <QrDisplay value={qr} size={180} />
              <div className="text-[11px] text-slate-600">Waiting for the phone…</div>
            </div>
            <div className="space-y-1.5">
              <div className="text-muted">
                No camera? In the app, choose <strong>Enter address and key</strong>, and enter these:
              </div>
              <CopyField label="Address" value={origin} />
              <CopyField label="Code" value={pairing.code} />
            </div>
            <Button onClick={pairing.cancel} variant="secondary" size="sm">
              Cancel
            </Button>
          </div>
        )}

        <div className="border-t border-line pt-2.5">
          {phonesQuery.isPending ? (
            <div className="text-muted">Loading…</div>
          ) : !phones || phones.length === 0 ? (
            <div className="text-muted">No phones connected yet.</div>
          ) : (
            <ul className="divide-y divide-line">
              {phones.map((phone) => (
                <li key={phone.id} className="flex items-center justify-between gap-3 py-2 first:pt-0">
                  <div className="min-w-0">
                    <div className="font-medium text-sm truncate">{phone.name}</div>
                    <div className="text-muted">
                      Connected {new Date(phone.createdAt).toLocaleDateString()}
                      {phone.lastUsedAt ? ` · last synced ${new Date(phone.lastUsedAt).toLocaleString()}` : ''}
                    </div>
                  </div>
                  <Button
                    onClick={() => void disconnect(phone)}
                    disabled={disconnectPhone.isPending && disconnectPhone.variables === phone.id}
                    variant="danger-soft"
                    size="sm"
                    className="shrink-0">
                    Disconnect
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}
