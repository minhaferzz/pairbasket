import {
  HOME_ASSISTANT_SOURCE,
  KEEP_LINK,
  deviceTitle,
  parseHomeAssistantDeviceId,
  rankHomeAssistantDevices,
  type Device,
  type ExternalLinkDraft,
} from '@pairbasket/shared';
import { useMemo } from 'react';
import { useAreaList, useDeviceList, useHomeAssistantDevices, useServerSettings } from '../lib/queries.js';
import { TextButton } from './Button.js';
import { Code } from './CodeBlock.js';
import { TextInput } from './Field.js';
import { Select } from './Select.js';

/**
 * With a connection to Home Assistant, its devices to pick from, likeliest first. Ones another
 * device is linked to can't be picked.
 */
function HomeAssistantPicker({
  id,
  device,
  value,
  onPick,
}: {
  id: string;
  device: Device;
  value: string | null;
  onPick: (haDeviceId: string) => void;
}) {
  const query = useHomeAssistantDevices();
  const areas = useAreaList();
  const devices = useDeviceList();
  const areaName = (device.areaId && areas.find((a) => a.id === device.areaId)?.name) || null;
  const ranked = useMemo(
    () => (query.data ? rankHomeAssistantDevices(device, query.data.devices, areaName) : []),
    [query.data, device, areaName]
  );
  const linkedTo = useMemo(
    () =>
      new Map(
        devices
          .filter((d) => d.externalSource === HOME_ASSISTANT_SOURCE && d.id !== device.id)
          .map((d) => [d.externalId, deviceTitle(d)])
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
  return (
    <Select
      id={`${id}-pick`}
      size="sm"
      autoFocus
      aria-label="Home Assistant device"
      value={value && ranked.some((ha) => ha.id === value) ? value : ''}
      onChange={(e) => onPick(e.target.value)}>
      <option value="">
        {query.isPending ? 'Reading Home Assistant’s devices…' : 'Choose its Home Assistant device…'}
      </option>
      {ranked.map((ha) => {
        const other = linkedTo.get(ha.id);
        return (
          <option key={ha.id} value={ha.id} disabled={other !== undefined}>
            {[ha.name || 'Unnamed device', ha.area, [ha.manufacturer, ha.model].filter(Boolean).join(' ')]
              .filter(Boolean)
              .join(' · ')}
            {other !== undefined ? ` (linked to ${other})` : ''}
          </option>
        );
      })}
    </Select>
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
            id={id}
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
