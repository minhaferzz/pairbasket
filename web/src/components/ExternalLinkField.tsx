import {
  HOME_ASSISTANT_SOURCE,
  KEEP_LINK,
  deviceTitle,
  externalIdFor,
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
        devices.flatMap((d) => {
          const haId = d.id === device.id ? null : externalIdFor(d, HOME_ASSISTANT_SOURCE);
          return haId ? [[haId, `Linked to ${deviceTitle(d)}`] as const] : [];
        })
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

/** An id from a system other than Home Assistant: "42 from hubitat", or "from an import". */
function OtherIdName({ source, externalId }: { source: string; externalId: string }) {
  return (
    <>
      <Code>{externalId}</Code>
      {source ? (
        <>
          {' '}
          from <Code>{source}</Code>
        </>
      ) : (
        ' from an import'
      )}
    </>
  );
}

/** A device's id from one system other than Home Assistant, which can be forgotten on Save. */
function OtherIdRow({
  source,
  externalId,
  forgotten,
  onForget,
}: {
  source: string;
  externalId: string;
  forgotten: boolean;
  onForget: (forget: boolean) => void;
}) {
  return forgotten ? (
    <p className="text-muted">
      <OtherIdName source={source} externalId={externalId} /> is forgotten when you press Save.{' '}
      <TextButton onClick={() => onForget(false)}>Undo</TextButton>
    </p>
  ) : (
    <p className="text-muted">
      <OtherIdName source={source} externalId={externalId} />.{' '}
      <TextButton onClick={() => onForget(true)}>Forget</TextButton>
    </p>
  );
}

/** The device's link to its Home Assistant device: link, change or forget it. */
function HomeAssistantLinkRow({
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
  const haId = externalIdFor(device, HOME_ASSISTANT_SOURCE);
  const keep = () => onChange(KEEP_LINK);
  const { data: settings } = useServerSettings();
  const connected = Boolean(settings?.homeAssistant?.url && settings.homeAssistant.hasToken);

  if (draft.kind === 'forget') {
    return (
      <p className="text-muted">
        Its Home Assistant link is forgotten when you press Save. <TextButton onClick={keep}>Undo</TextButton>
      </p>
    );
  }

  if (draft.kind === 'link') {
    const text = draft.text.trim();
    const parsed = text ? parseHomeAssistantDeviceId(text) : null;
    return (
      <div className="space-y-1">
        {connected && (
          <HomeAssistantPicker
            device={device}
            value={parsed}
            onPick={(haDeviceId) => onChange({ kind: 'link', text: haDeviceId })}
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
          <TextButton onClick={keep}>Cancel</TextButton>
        </p>
      </div>
    );
  }

  const startLinking = () => onChange({ kind: 'link', text: '' });
  return haId ? (
    <p className="text-muted">
      Home Assistant device <Code>{haId}</Code>.{' '}
      <span className="inline-flex gap-3">
        <TextButton onClick={startLinking}>Change</TextButton>
        <TextButton onClick={() => onChange({ kind: 'forget' })}>Forget</TextButton>
      </span>
    </p>
  ) : (
    <p className="text-muted">
      Not linked to Home Assistant. <TextButton onClick={startLinking}>Link to Home Assistant</TextButton>
    </p>
  );
}

/**
 * A device's links to other systems, in its Edit dialog: its Home Assistant device, and the ids
 * scripts' imports gave it, one per system. Link, change or forget its Home Assistant device, and
 * forget the others; nothing changes until the form is saved.
 */
export function ExternalLinkField({
  id,
  device,
  draft,
  onChange,
  forgotten,
  onForgottenChange,
}: {
  id: string;
  device: Device;
  draft: ExternalLinkDraft;
  onChange: (draft: ExternalLinkDraft) => void;
  /** Sources other than Home Assistant whose ids are forgotten on Save. */
  forgotten: readonly string[];
  onForgottenChange: (sources: string[]) => void;
}) {
  const others = device.external.filter((e) => e.source !== HOME_ASSISTANT_SOURCE);
  return (
    <div className="space-y-1">
      <HomeAssistantLinkRow id={id} device={device} draft={draft} onChange={onChange} />
      {others.map((e) => (
        <OtherIdRow
          key={e.source}
          source={e.source}
          externalId={e.id}
          forgotten={forgotten.includes(e.source)}
          onForget={(forget) =>
            onForgottenChange(forget ? [...forgotten, e.source] : forgotten.filter((source) => source !== e.source))
          }
        />
      ))}
    </div>
  );
}
