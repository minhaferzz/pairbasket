import type { PhoneKey } from '@pairbasket/shared';
import { Check, Pencil, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { usePairing } from '../../hooks/usePairing.js';
import { connectLink, isPhoneBrowser } from '../../lib/connectLink.js';
import { Button, IconButton, buttonClass } from '../Button.js';
import { Panel } from '../Card.js';
import { useConfirm } from '../Confirm.js';
import { CopyField } from '../CopyField.js';
import { TextInput } from '../Field.js';
import { QrDisplay } from '../QrDisplay.js';
import type { Banner } from './useBanner.js';
import { useDisconnectPhone, useRenamePhone } from '../../lib/mutations.js';
import { usePhoneKeys } from '../../lib/queries.js';

/**
 * Settings › Phones and tablets: those with a key of their own, Connect a phone or tablet (a one-time QR, or on
 * a phone itself a link that opens the app), Rename (two of the same model connect as
 * "iPhone 15" and "iPhone 15 (2)") and Disconnect.
 */
export function PhonesSection({ banner }: { banner: Banner }) {
  const confirm = useConfirm();
  // None for a server from before phone keys (its list fails).
  const phonesQuery = usePhoneKeys();
  const phones = phonesQuery.data ?? null;
  const disconnectPhone = useDisconnectPhone();
  const renamePhone = useRenamePhone();
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const pairing = usePairing({ onConnected: (name) => banner.setMessage(`${name} is connected.`) });
  const origin = window.location.origin;
  const qr = pairing.code ? JSON.stringify({ serverUrl: origin, apiKey: pairing.code }) : null;
  // On a phone, the QR can't be scanned by the phone showing it: the app opens from a link instead.
  const link = pairing.code ? connectLink(origin, pairing.code) : null;

  const rename = (phone: PhoneKey, raw: string) => {
    const name = raw.trim();
    if (renamePhone.isPending) return;
    if (!name || name === phone.name) {
      setEditing(null);
      return;
    }
    void banner.runAction(`Could not rename ${phone.name}`, async () => {
      const renamed = await renamePhone.mutateAsync({ id: phone.id, name });
      setEditing(null);
      banner.setMessage(`Renamed ${phone.name} to ${renamed.name}.`);
    });
  };

  const disconnect = async (phone: PhoneKey) => {
    const confirmed = await confirm({
      title: `Disconnect ${phone.name}?`,
      message: 'It stops syncing until it’s connected again, and keeps its codes.',
      confirmLabel: 'Disconnect',
      destructive: true,
    });
    if (!confirmed) return;
    void banner.runAction(`Could not disconnect ${phone.name}`, async () => {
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
              Your phones and tablets
            </div>
            <div className="text-muted">
              To add one, click <strong>Connect a phone or tablet</strong> and scan the QR in the app, under Settings ›
              Connect a server.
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
              <span>Connect a phone or tablet</span>
            </Button>
          )}
        </div>

        {pairing.expired && !pairing.code && (
          <div className="text-amber-700 dark:text-amber-400">
            That QR expired. Click <strong>Connect a phone or tablet</strong> for a new one.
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
                  Opens the app here, if it’s installed. Or scan the QR from another phone or tablet.
                </div>
              </div>
            )}
            <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col items-center gap-2 text-slate-900">
              <QrDisplay value={qr} size={180} />
              <div className="text-[11px] text-slate-600">Waiting for the app…</div>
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
            <div className="text-muted">No phones or tablets connected yet.</div>
          ) : (
            <ul className="divide-y divide-line">
              {phones.map((phone) => {
                const isEditing = editing?.id === phone.id;
                return (
                  <li key={phone.id} className="flex items-center justify-between gap-3 py-2 first:pt-0">
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <TextInput
                            size="sm"
                            value={editing.name}
                            maxLength={100}
                            onChange={(e) => setEditing({ id: phone.id, name: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setEditing(null);
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                rename(phone, editing.name);
                              }
                            }}
                            aria-label={`New name for ${phone.name}`}
                            autoFocus
                            className="text-sm"
                          />
                          <IconButton
                            onClick={() => rename(phone, editing.name)}
                            disabled={renamePhone.isPending}
                            tone="success"
                            label="Save">
                            <Check className="w-4 h-4" />
                          </IconButton>
                          <IconButton onClick={() => setEditing(null)} label="Cancel">
                            <X className="w-4 h-4" />
                          </IconButton>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="font-medium text-sm truncate">{phone.name}</span>
                          <IconButton
                            onClick={() => setEditing({ id: phone.id, name: phone.name })}
                            title="Rename"
                            tone="brand"
                            label={`Rename ${phone.name}`}>
                            <Pencil className="w-3.5 h-3.5" />
                          </IconButton>
                        </div>
                      )}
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
                );
              })}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}
