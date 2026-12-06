import {
  HOME_ASSISTANT_SOURCE,
  appScanLink,
  externalIdFor,
  type Device,
  type HomeAssistantDevice,
} from '@pairbasket/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { deviceItems, haDetails } from '../lib/homeAssistantItems.js';
import { useLinkOneToHomeAssistant } from '../lib/linkHomeAssistant.js';
import { keys, useAreaList, useDeviceList, useHomeAssistantDevices, useServerSettings } from '../lib/queries.js';
import { isTouchDevice } from '../lib/secureScan.js';
import { AddScanModal } from './AddScanModal.js';
import { Button, buttonClass } from './Button.js';
import { FindPicker } from './FindPicker.js';
import { Modal, ModalHeader } from './Modal.js';
import type { ToastMessage } from './Toast.js';

/** How often the device list is read again while waiting for the phone app to save the device. */
const APP_POLL_MS = 4_000;
/** How long to keep reading it: scanning, naming and syncing one device takes a minute or two. */
const APP_POLL_FOR_MS = 5 * 60_000;

interface NotLinkedModalProps {
  /** The Home Assistant device the link was for, which no device here is linked to. */
  haDeviceId: string;
  httpsPort: number | null;
  onClose: () => void;
  /** Opens a device: the one just added or linked, or one the phone app saved meanwhile. */
  onOpen: (device: Device) => void;
  onNotice: (notice: ToastMessage) => void;
}

/**
 * Opened from a link to a Home Assistant device (`#device/homeassistant/<id>`, such as from a
 * Home Assistant dashboard) that no device here is linked to: add it by scanning its sticker,
 * here or in the phone app, or link it to a device that's already here.
 *
 * While it's open, a device that turns up linked to it (saved in the phone app, then synced)
 * is opened in its place.
 */
export function NotLinkedModal({ haDeviceId, httpsPort, onClose, onOpen, onNotice }: NotLinkedModalProps) {
  const devices = useDeviceList();
  const areas = useAreaList();
  const settings = useServerSettings().data;
  const connected = Boolean(settings?.homeAssistant?.url && settings.homeAssistant.hasToken);
  const haQuery = useHomeAssistantDevices({ enabled: connected });
  const ha = haQuery.data?.devices.find((d) => d.id === haDeviceId) ?? null;
  const linkOne = useLinkOneToHomeAssistant();
  const [step, setStep] = useState<'choose' | 'add' | 'pick'>('choose');
  const [onPhone] = useState(isTouchDevice);

  // Saved in the phone app and synced: open it. Only while choosing, so adding or linking it
  // here finishes (and says so) before the device opens.
  const arrived = devices.find((d) => externalIdFor(d, HOME_ASSISTANT_SOURCE) === haDeviceId);
  useEffect(() => {
    if (arrived && step === 'choose') onOpen(arrived);
  }, [arrived, step, onOpen]);

  // After "Scan in the app": the list is read again on coming back to this page, and every few
  // seconds meanwhile, for a phone that syncs a little after it saves.
  const client = useQueryClient();
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  useEffect(() => {
    if (waitingSince === null) return;
    const timer = window.setInterval(() => {
      if (Date.now() - waitingSince > APP_POLL_FOR_MS) window.clearInterval(timer);
      else if (document.visibilityState === 'visible') void client.invalidateQueries({ queryKey: keys.devices });
    }, APP_POLL_MS);
    return () => window.clearInterval(timer);
  }, [waitingSince, client]);

  const areaNames = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  // What's known of it: Home Assistant's details, or only its id when it can't be asked.
  const subject: HomeAssistantDevice = ha ?? {
    id: haDeviceId,
    name: '',
    manufacturer: null,
    model: null,
    serialNumber: null,
    area: null,
    integration: null,
  };
  const title = ha?.name || 'This Home Assistant device';
  const details = ha
    ? haDetails(ha)
    : connected && haQuery.isPending
      ? 'Reading Home Assistant…'
      : connected && haQuery.isSuccess
        ? 'Home Assistant doesn’t list it: it may be disabled or deleted.'
        : `Home Assistant device ${haDeviceId}`;

  if (step === 'add') {
    return (
      <AddScanModal
        httpsPort={httpsPort}
        onClose={onClose}
        prefill={{
          name: ha?.name,
          manufacturer: ha?.manufacturer,
          model: ha?.model,
          areaId: areas.find((a) => ha?.area && a.name.toLowerCase() === ha.area.toLowerCase())?.id ?? null,
        }}
        note={`Linked to ${ha?.name ? `Home Assistant’s ${ha.name}` : 'this Home Assistant device'} when you save it.`}
        onCreated={async (device) => {
          const result = await linkOne.run(device, haDeviceId, ha, { added: true });
          onNotice({ kind: result.linked ? 'info' : 'error', message: result.message });
        }}
      />
    );
  }

  if (step === 'pick') {
    const linkedElsewhere = new Map(
      devices.filter((d) => externalIdFor(d, HOME_ASSISTANT_SOURCE)).map((d) => [d.id, 'Linked to another device'])
    );
    return (
      <FindPicker
        title="Choose the device here"
        subject={{ name: ha?.name || 'Home Assistant device', details }}
        items={deviceItems(subject, devices, areaNames, linkedElsewhere)}
        value={null}
        defaultArea={ha?.area}
        onPick={(deviceId) => {
          const device = devices.find((d) => d.id === deviceId)!;
          void linkOne.run(device, haDeviceId, ha).then((result) => {
            onNotice({ kind: result.linked ? 'info' : 'error', message: result.message });
            if (result.linked) onOpen(device);
            else onClose();
          });
        }}
        onClose={() => setStep('choose')}
      />
    );
  }

  const appLink = appScanLink({
    haDeviceId,
    name: ha?.name ?? null,
    manufacturer: ha?.manufacturer ?? null,
    model: ha?.model ?? null,
    area: ha?.area ?? null,
  });
  return (
    <Modal
      onClose={onClose}
      labelledBy="not-linked-title"
      describedBy="not-linked-message"
      className="max-w-sm space-y-4 p-5 text-sm">
      <ModalHeader id="not-linked-title" title={title} subtitle={details} onClose={onClose} />
      <p id="not-linked-message" className="text-soft">
        It isn’t in PairBasket yet. Scan its sticker to add it, or link it to a device that’s already here.
      </p>
      <div className="grid gap-2">
        {onPhone && (
          <a
            href={appLink}
            className={buttonClass({ variant: 'primary', size: 'lg', block: true })}
            onClick={() => setWaitingSince(Date.now())}>
            Scan in the PairBasket app
          </a>
        )}
        <Button variant={onPhone ? 'secondary' : 'primary'} size="lg" block onClick={() => setStep('add')}>
          {onPhone ? 'Scan here instead' : 'Add it'}
        </Button>
        <Button variant="secondary" size="lg" block disabled={!devices.length} onClick={() => setStep('pick')}>
          Link to a device here
        </Button>
      </div>
      {onPhone && (
        <p className="text-xs text-muted">
          {waitingSince
            ? 'Once the app has saved it and synced, it opens here.'
            : 'The app needs to be on this phone. Saved there, it opens here once the app syncs.'}
        </p>
      )}
    </Modal>
  );
}
