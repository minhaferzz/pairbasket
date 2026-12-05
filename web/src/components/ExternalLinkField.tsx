import {
  HOME_ASSISTANT_SOURCE,
  KEEP_LINK,
  parseHomeAssistantDeviceId,
  type Device,
  type ExternalLinkDraft,
} from '@pairbasket/shared';
import { TextButton } from './Button.js';
import { Code } from './CodeBlock.js';
import { TextInput } from './Field.js';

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
        <TextInput
          id={id}
          size="sm"
          autoFocus
          value={draft.text}
          valid={parsed !== null}
          aria-invalid={text !== '' && parsed === null}
          aria-describedby={`${id}-note`}
          placeholder="http://homeassistant.local:8123/config/devices/device/…"
          onChange={(e) => onChange({ kind: 'link', text: e.target.value })}
        />
        <p id={`${id}-note`} className={text && !parsed ? 'text-red-600 dark:text-red-400' : 'text-muted'}>
          {text && !parsed
            ? 'That isn’t a Home Assistant device’s address or id.'
            : parsed
              ? `Linked to Home Assistant device ${parsed} when you press Save.`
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
