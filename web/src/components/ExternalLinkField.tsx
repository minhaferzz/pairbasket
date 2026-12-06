import {
  HOME_ASSISTANT_SOURCE,
  KEEP_LINK,
  deviceTitle,
  externalIdFor,
  parseHomeAssistantDeviceId,
  type Device,
  type ExternalLinkDraft,
} from '@pairbasket/shared';
import { useMemo, useState, type ReactNode } from 'react';
import { deviceDetails, homeAssistantItems } from '../lib/homeAssistantItems.js';
import {
  useAreaList,
  useCachedHomeAssistantDevices,
  useDeviceList,
  useHomeAssistantDevices,
  useHomeAssistantIgnored,
  useServerSettings,
} from '../lib/queries.js';
import { TextButton } from './Button.js';
import { Panel } from './Card.js';
import { Code } from './CodeBlock.js';
import { TextInput } from './Field.js';
import { FindPicker } from './FindPicker.js';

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

/**
 * The device's link to its Home Assistant device: shows the linked card (with its HA device name
 * when cached and co-located Fill blanks action). When connected, Change / Link to Home Assistant
 * opens FindPicker immediately without a competing paste box; "Paste device URL or ID instead" in
 * the picker footer switches cleanly into paste mode.
 */
function HomeAssistantLinkRow({
  id,
  device,
  draft,
  onChange,
  fillAction,
}: {
  id: string;
  device: Device;
  draft: ExternalLinkDraft;
  onChange: (draft: ExternalLinkDraft) => void;
  fillAction?: ReactNode;
}) {
  const haId = externalIdFor(device, HOME_ASSISTANT_SOURCE);
  const { data: settings } = useServerSettings();
  const connected = Boolean(settings?.homeAssistant?.url && settings.homeAssistant.hasToken);
  const cachedHa = useCachedHomeAssistantDevices();
  const areas = useAreaList();
  const devices = useDeviceList();
  const ignored = useHomeAssistantIgnored();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const parsed = draft.kind === 'link' && draft.text.trim() ? parseHomeAssistantDeviceId(draft.text.trim()) : null;
  const activeHaId = draft.kind === 'link' ? parsed : draft.kind === 'keep' ? haId : null;
  const query = useHomeAssistantDevices({ enabled: connected && (pickerOpen || Boolean(activeHaId)) });
  const haDevice = activeHaId ? (cachedHa ?? query.data)?.devices.find((d) => d.id === activeHaId) : undefined;

  const areaName = (device.areaId && areas.find((a) => a.id === device.areaId)?.name) || null;
  const taken = useMemo(
    () =>
      new Map(
        devices.flatMap((d) => {
          const otherId = d.id === device.id ? null : externalIdFor(d, HOME_ASSISTANT_SOURCE);
          return otherId ? [[otherId, `Linked to ${deviceTitle(d)}`] as const] : [];
        })
      ),
    [devices, device.id]
  );

  const keep = () => {
    setPickerOpen(false);
    setPasteMode(false);
    onChange(KEEP_LINK);
  };

  const startLinking = () => {
    if (connected) {
      setPasteMode(false);
      setPickerOpen(true);
    } else {
      setPasteMode(true);
      onChange({ kind: 'link', text: '' });
    }
  };

  const pickerDialog = connected && pickerOpen && (
    <FindPicker
      title="Choose its Home Assistant device"
      subject={{ name: deviceTitle(device), details: deviceDetails(device, areaName) }}
      items={homeAssistantItems(device, query.data?.devices ?? [], areaName, taken, ignored)}
      value={activeHaId}
      defaultArea={areaName}
      kindFilter
      loading={query.isPending}
      error={query.error ? query.error.message || 'Home Assistant’s devices couldn’t be read.' : null}
      footerAction={
        <TextButton
          tone="muted"
          onClick={() => {
            setPickerOpen(false);
            setPasteMode(true);
            onChange({ kind: 'link', text: draft.kind === 'link' ? draft.text : '' });
          }}>
          Paste device URL or ID instead
        </TextButton>
      }
      onPick={(haDeviceId) => {
        setPickerOpen(false);
        setPasteMode(false);
        onChange({ kind: 'link', text: haDeviceId });
      }}
      onClear={
        draft.kind === 'link' && parsed
          ? () => {
              setPickerOpen(false);
              keep();
            }
          : undefined
      }
      onClose={() => setPickerOpen(false)}
    />
  );

  if (draft.kind === 'forget') {
    return (
      <>
        <p className="text-muted">
          Its Home Assistant link is forgotten when you press Save. <TextButton onClick={keep}>Undo</TextButton>
        </p>
        {pickerDialog}
      </>
    );
  }

  // Paste mode (when disconnected, or when switched explicitly from FindPicker's footer).
  if (draft.kind === 'link' && (!connected || pasteMode)) {
    const text = draft.text.trim();
    return (
      <>
        <div className="space-y-1.5">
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
            {connected && (
              <TextButton
                onClick={() => {
                  setPasteMode(false);
                  setPickerOpen(true);
                }}>
                Choose from list
              </TextButton>
            )}{' '}
            <TextButton tone="muted" onClick={keep}>
              Cancel
            </TextButton>
          </p>
          {parsed && fillAction && <Panel className="p-3">{fillAction}</Panel>}
        </div>
        {pickerDialog}
      </>
    );
  }

  // Linked (saved or freshly picked from FindPicker): clean card with HA name + co-located fillAction.
  if (activeHaId) {
    return (
      <>
        <Panel className="p-3 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-medium text-control">
                {haDevice?.name ? (
                  <>
                    {haDevice.name} <span className="font-normal text-muted">· Home Assistant</span>
                  </>
                ) : (
                  'Home Assistant device'
                )}
              </p>
              <p className="truncate text-muted" title={activeHaId}>
                <Code>{activeHaId}</Code>
              </p>
              {draft.kind === 'link' && (
                <p className="text-muted">Linked to Home Assistant device {activeHaId} when you press Save.</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <TextButton onClick={startLinking}>Change</TextButton>
              {draft.kind === 'link' ? (
                <TextButton tone="muted" onClick={keep}>
                  Cancel
                </TextButton>
              ) : (
                <TextButton tone="muted" onClick={() => onChange({ kind: 'forget' })}>
                  Forget
                </TextButton>
              )}
            </div>
          </div>
          {fillAction}
        </Panel>
        {pickerDialog}
      </>
    );
  }

  return (
    <>
      <p className="text-muted">
        Not linked to Home Assistant. <TextButton onClick={startLinking}>Link to Home Assistant</TextButton>
      </p>
      {pickerDialog}
    </>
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
  fillAction,
}: {
  id: string;
  device: Device;
  draft: ExternalLinkDraft;
  onChange: (draft: ExternalLinkDraft) => void;
  /** Sources other than Home Assistant whose ids are forgotten on Save. */
  forgotten: readonly string[];
  onForgottenChange: (sources: string[]) => void;
  fillAction?: ReactNode;
}) {
  const others = device.external.filter((e) => e.source !== HOME_ASSISTANT_SOURCE);
  return (
    <div className="space-y-1.5">
      <HomeAssistantLinkRow id={id} device={device} draft={draft} onChange={onChange} fillAction={fillAction} />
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
