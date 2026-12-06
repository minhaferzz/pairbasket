import {
  HOME_ASSISTANT_SOURCE,
  KEEP_LINK,
  deviceTitle,
  parseHomeAssistantDeviceId,
  type Device,
  type ExternalLinkDraft,
} from '@pairbasket/shared';
import { useMemo, useState } from 'react';
import { deviceDetails, haLabel, homeAssistantItems } from '../lib/homeAssistantItems.js';
import {
  useAreaList,
  useDeviceList,
  useHomeAssistantDevices,
  useHomeAssistantIgnored,
  useServerSettings,
} from '../lib/queries.js';
import { TextButton } from './Button.js';
import { Code } from './CodeBlock.js';
import { TextInput } from './Field.js';
import { FindPicker, PickerButton } from './FindPicker.js';

/**
 * With a connection to Home Assistant, a button that opens a search of its devices, likeliest
 * first. It opens by itself when linking starts. Ones another device is linked to can't be picked.
 */
function HomeAssistantPicker({
  device,
  value,
  onPick,
}: {
  device: Device;
  value: string | null;
  onPick: (haDeviceId: string) => void;
}) {
  const query = useHomeAssistantDevices();
  const areas = useAreaList();
  const devices = useDeviceList();
  const ignored = useHomeAssistantIgnored();
  const [open, setOpen] = useState(true);
  const areaName = (device.areaId && areas.find((a) => a.id === device.areaId)?.name) || null;
  const taken = useMemo(
    () =>
      new Map(
        devices
          .filter((d) => d.externalSource === HOME_ASSISTANT_SOURCE && d.id !== device.id)
          .map((d) => [d.externalId!, `Linked to ${deviceTitle(d)}`])
      ),
    [devices, device.id]
  );
  if (query.error) {
    return (
      <p className="text-muted">
        Home Assistant’s devices couldn’t be read: {query.error.message} Paste the address instead.
      </p>
    );
  }
  const chosen = value ? query.data?.devices.find((ha) => ha.id === value) : undefined;
  return (
    <>
      <PickerButton
        aria-label="Home Assistant device"
        label={chosen ? haLabel(chosen) : null}
        placeholder={query.isPending ? 'Reading Home Assistant’s devices…' : 'Choose its Home Assistant device…'}
        onClick={() => setOpen(true)}
      />
      {open && query.data && (
        <FindPicker
          title="Choose its Home Assistant device"
          subject={{ name: deviceTitle(device), details: deviceDetails(device, areaName) }}
          items={homeAssistantItems(device, query.data.devices, areaName, taken, ignored)}
          value={value}
          defaultArea={areaName}
          kindFilter
          onPick={(haId) => {
            setOpen(false);
            onPick(haId);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** How a device's link reads: "Home Assistant device 3f2a9c0d…", or an import's id and source. */
function LinkName({ device }: { device: Device }) {
  if (device.externalSource === HOME_ASSISTANT_SOURCE) {
    return (
      <>
        Home Assistant device <Code>{device.externalId}</Code>
      </>
    );
  }
  return (
    <>
      <Code>{device.externalId}</Code>
      {device.externalSource ? (
        <>
          {' '}
          from <Code>{device.externalSource}</Code>
        </>
      ) : (
        ' from an import'
      )}
    </>
  );
}

/**
 * A device's link to another system, in its Edit dialog: its Home Assistant device, or the id a
 * script's import gave it. Link, change or forget it; nothing changes until the form is saved.
 */
export function ExternalLinkField({
  id,
  device,
  draft,
  onChange,
}: {
  id: string;
  device: Device;
  draft: ExternalLinkDraft;
  onChange: (draft: ExternalLinkDraft) => void;
}) {
  const linked = device.externalId !== null;
  const keep = () => onChange(KEEP_LINK);
  const { data: settings } = useServerSettings();
  const connected = Boolean(settings?.homeAssistant?.url && settings.homeAssistant.hasToken);

  if (draft.kind === 'forget') {
    return (
      <p className="text-muted">
        Forgotten when you press Save. <TextButton onClick={keep}>Undo</TextButton>
      </p>
    );
  }

  if (draft.kind === 'link') {
    const text = draft.text.trim();
    const parsed = text ? parseHomeAssistantDeviceId(text) : null;
    const replaces = linked && device.externalSource !== HOME_ASSISTANT_SOURCE;
    return (
      <div className="space-y-1">
        {connected && (
          <HomeAssistantPicker
            device={device}
            value={parsed}
            onPick={(haId) => onChange({ kind: 'link', text: haId })}
          />
        )}
        <TextInput
          id={id}
          size="sm"
          autoFocus={!connected}
          value={draft.text}
          valid={parsed !== null}
          aria-invalid={text !== '' && parsed === null}
          aria-describedby={`${id}-note`}
          placeholder={
            connected
              ? 'Or paste the address of its page in Home Assistant'
              : 'http://homeassistant.local:8123/config/devices/device/…'
          }
          onChange={(e) => onChange({ kind: 'link', text: e.target.value })}
        />
        <p id={`${id}-note`} className={text && !parsed ? 'text-red-600 dark:text-red-400' : 'text-muted'}>
          {text && !parsed
            ? 'That isn’t a Home Assistant device’s address or id.'
            : parsed
              ? `Linked to Home Assistant device ${parsed} when you press Save.`
              : connected
                ? 'Pick it from Home Assistant’s devices, or paste the address of its page.'
                : 'In Home Assistant, open the device under Settings › Devices & services › Devices, and paste the page’s address here.'}{' '}
          {replaces && 'This replaces its id from an import. '}
          <TextButton onClick={keep}>Cancel</TextButton>
        </p>
      </div>
    );
  }

  const startLinking = () => onChange({ kind: 'link', text: '' });
  return linked ? (
    <p className="text-muted">
      <LinkName device={device} />.{' '}
      <span className="inline-flex gap-3">
        <TextButton onClick={startLinking}>
          {device.externalSource === HOME_ASSISTANT_SOURCE ? 'Change' : 'Link to Home Assistant'}
        </TextButton>
        <TextButton onClick={() => onChange({ kind: 'forget' })}>Forget</TextButton>
      </span>
    </p>
  ) : (
    <p className="text-muted">
      Not linked. <TextButton onClick={startLinking}>Link to Home Assistant</TextButton>
    </p>
  );
}
