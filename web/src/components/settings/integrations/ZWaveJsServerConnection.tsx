import {
  ApiClientError,
  normalizeZWaveJsServerUrl,
  plural,
  type ZWaveJsServerEntriesResponse,
  type ZWaveJsServerStatus,
} from '@pairbasket/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../../../lib/api.js';
import { useZWaveJsServerConnection } from '../../../lib/mutations.js';
import { keys } from '../../../lib/queries.js';
import { useZWaveJsServerStats } from '../../../lib/zwaveJsServerStats.js';
import { Button, TextButton, linkClass } from '../../Button.js';
import { useConfirm } from '../../Confirm.js';
import { Field, TextInput } from '../../Field.js';
import { SettingsGroup } from '../SettingsGroup.js';
import { ConnectedRow } from './ConnectedRow.js';
import type { Banner } from '../useBanner.js';

/** Z-Wave JS UI's own page on its settings, at the section with the WS Server. */
export const ZWAVE_JS_UI_SETUP_DOCS = 'https://zwave-js.github.io/zwave-js-ui/#/usage/setup?id=home-assistant';

/** Failures that mean the WS Server may be off, or Z-Wave JS UI not ready: how to turn it on helps. */
const NEEDS_SERVER_HELP = new Set(['ZWJS_UNREACHABLE', 'ZWJS_TIMEOUT', 'ZWJS_NOT_READY']);

/** How to turn on the WS Server, and why it should stay on the home network. */
function WsServerHelp({ id }: { id?: string }) {
  return (
    <p id={id} className="text-muted leading-relaxed">
      Turn on the WS Server in Z-Wave JS UI (<span className="font-medium">Settings › Home Assistant › WS Server</span>,
      port 3000) once the controller is ready.{' '}
      <a href={ZWAVE_JS_UI_SETUP_DOCS} target="_blank" rel="noreferrer" className={linkClass}>
        How to turn it on
      </a>
      . Keep it on your home network, as it has no password.
    </p>
  );
}

/**
 * Settings › Integrations › Z-Wave JS UI › Connect: the address of the Z-Wave JS server Z-Wave JS UI
 * serves, saved once a read works, and reading its SmartStart list into the import preview. There's
 * no login, and PairBasket only reads.
 */
export function ZWaveJsServerConnectionGroup({
  banner,
  status,
  onRead,
  readNow = false,
  onReadStarted,
}: {
  banner: Banner;
  status: ZWaveJsServerStatus;
  /** The list as read, for the import preview. */
  onRead: (read: ZWaveJsServerEntriesResponse) => void;
  /** Read the saved address's list as soon as it's known (the dashboard strip's Import). */
  readNow?: boolean;
  onReadStarted?: () => void;
}) {
  const client = useQueryClient();
  const id = useId();
  const confirm = useConfirm();
  const { save, remove } = useZWaveJsServerConnection();
  const stats = useZWaveJsServerStats();
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(status.url ?? '');
  const [reading, setReading] = useState(false);
  // The last read failed in a way the WS Server help speaks to.
  const [needsHelp, setNeedsHelp] = useState(false);

  const typedUrl = normalizeZWaveJsServerUrl(url);
  const busy = reading || save.isPending;

  /** Reads the list (from `from`, or the saved address), then hands it to the preview. */
  const read = (from: { url?: string }, failure: string) =>
    banner.runAction(failure, async () => {
      if (busy) return;
      setReading(true);
      setNeedsHelp(false);
      try {
        const result = await api.readZWaveJsServerEntries(from);
        if (from.url) {
          await save.mutateAsync(result.url);
          setUrl(result.url);
          setEditing(false);
        }
        // Refresh the dashboard count: the server kept a re-read of the saved address, and a new
        // address will be read fresh once saved.
        void client.invalidateQueries({ queryKey: keys.zwaveJsServerSummary });
        banner.setMessage(
          `Read ${plural(result.entries.length, 'SmartStart entry', 'SmartStart entries')} from Z-Wave JS${result.serverVersion ? ` server ${result.serverVersion}` : ''}.`
        );
        onRead(result);
      } catch (err) {
        if (err instanceof ApiClientError && NEEDS_SERVER_HELP.has(err.code)) setNeedsHelp(true);
        throw err;
      } finally {
        setReading(false);
      }
    });

  const disconnect = () =>
    banner.runAction('The address couldn’t be removed', async () => {
      const ok = await confirm({
        title: 'Disconnect from Z-Wave JS UI?',
        message: 'PairBasket will forget the address. Devices you’ve imported stay.',
        confirmLabel: 'Disconnect',
        destructive: true,
      });
      if (!ok) return;
      await remove.mutateAsync();
      setUrl('');
      setNeedsHelp(false);
      banner.setMessage('Disconnected from Z-Wave JS UI. Devices you’ve imported stay.');
    });

  // Once per visit: the dashboard strip's Import lands here to read the list.
  const readStarted = useRef(false);
  useEffect(() => {
    if (!readNow || !status.url || readStarted.current) return;
    readStarted.current = true;
    onReadStarted?.();
    void read({}, 'Couldn’t read the SmartStart list');
    // `read` and `onReadStarted` are new each render; this runs once, when the address is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readNow, status.url]);

  const cancel = () => {
    setUrl(status.url ?? '');
    setNeedsHelp(false);
    setEditing(false);
  };

  if (status.url && !editing) {
    return (
      <SettingsGroup title="Connection">
        <ConnectedRow url={status.url}>
          <TextButton
            onClick={() => {
              setUrl(status.url ?? '');
              setEditing(true);
            }}>
            Change
          </TextButton>
          <TextButton tone="muted" disabled={remove.isPending} onClick={() => void disconnect()}>
            Disconnect
          </TextButton>
        </ConnectedRow>
        {stats.summaryText || stats.attention ? (
          <p className="text-muted tabular-nums">
            {stats.summaryText}
            {stats.summaryText && stats.attention ? ' · ' : null}
            {stats.attention && (
              <span className="font-medium text-amber-700 dark:text-amber-400">{stats.attention}</span>
            )}
          </p>
        ) : stats.loaded ? (
          <p className="text-muted">All SmartStart entries are saved.</p>
        ) : null}
        <div>
          <Button variant="primary" disabled={busy} onClick={() => void read({}, 'Couldn’t read the SmartStart list')}>
            {reading ? 'Reading…' : 'Read SmartStart list'}
          </Button>
        </div>
        {needsHelp ? (
          <WsServerHelp />
        ) : (
          <p className="text-muted">
            PairBasket checks for new entries when you open the app, and never changes Z-Wave JS UI.
          </p>
        )}
      </SettingsGroup>
    );
  }

  return (
    <SettingsGroup title="Connection">
      <p className="text-soft leading-relaxed">
        Read your SmartStart list live, with each entry’s name and location. PairBasket only reads and never changes
        Z-Wave JS UI.
      </p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (typedUrl && !busy) void read({ url }, 'Couldn’t connect to Z-Wave JS UI');
        }}>
        <Field htmlFor={`${id}-url`} label="WS Server address">
          <TextInput
            id={`${id}-url`}
            value={url}
            inputMode="url"
            autoComplete="off"
            placeholder="ws://192.168.1.10:3000"
            aria-invalid={url.trim() !== '' && typedUrl === null}
            aria-describedby={`${id}-help`}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
        <WsServerHelp id={`${id}-help`} />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={!typedUrl || busy}>
            {busy ? 'Connecting…' : 'Connect'}
          </Button>
          {status.url && <Button onClick={cancel}>Cancel</Button>}
        </div>
      </form>
    </SettingsGroup>
  );
}
