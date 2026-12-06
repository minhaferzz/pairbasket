import { normalizeHomeAssistantUrl, plural, type HomeAssistantStatus } from '@pairbasket/shared';
import { useId, useState } from 'react';
import { api } from '../../../lib/api.js';
import { useHomeAssistantConnection } from '../../../lib/mutations.js';
import { Button, TextButton } from '../../Button.js';
import { useConfirm } from '../../Confirm.js';
import { Field, TextInput } from '../../Field.js';
import { SettingsGroup } from '../SettingsGroup.js';
import type { Banner } from '../useBanner.js';

/** What a test found, in a sentence. */
const connectedTo = (version: string, deviceCount: number) =>
  `Connected to Home Assistant${version ? ` ${version}` : ''}, with ${plural(deviceCount, 'device')}.`;

/**
 * Settings › Integrations › Home Assistant › Connection: its address and a long-lived access token,
 * saved on the server, which reads Home Assistant's device list with them when asked. The token is
 * never shown again once saved.
 */
export function HomeAssistantConnectionGroup({ banner, status }: { banner: Banner; status: HomeAssistantStatus }) {
  const id = useId();
  const confirm = useConfirm();
  const { save, remove } = useHomeAssistantConnection();
  const connected = status.url !== null && status.hasToken;
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(status.url ?? '');
  const [token, setToken] = useState('');
  const [testing, setTesting] = useState(false);

  const typedUrl = normalizeHomeAssistantUrl(url);
  // A saved token is kept only for the address it was saved with.
  const keepsToken = status.hasToken && typedUrl !== null && typedUrl === status.url;
  const canSend = typedUrl !== null && (token.trim() !== '' || keepsToken);

  const test = (connection: { url?: string; token?: string }) =>
    banner.runAction('Couldn’t connect to Home Assistant', async () => {
      setTesting(true);
      try {
        const result = await api.testHomeAssistant(connection);
        banner.setMessage(connectedTo(result.version, result.deviceCount));
      } finally {
        setTesting(false);
      }
    });

  const submit = () =>
    banner.runAction('The connection couldn’t be saved', async () => {
      if (save.isPending) return;
      await save.mutateAsync({ url, token: token.trim() || undefined });
      setToken('');
      setEditing(false);
      banner.setMessage('Saved. Testing the connection…');
      setTesting(true);
      try {
        const result = await api.testHomeAssistant({});
        banner.setMessage(connectedTo(result.version, result.deviceCount));
      } catch (err) {
        banner.setMessage(null);
        banner.setError(
          `Saved, but couldn’t connect to Home Assistant: ${err instanceof Error && err.message ? err.message : 'check the address and token.'}`
        );
      } finally {
        setTesting(false);
      }
    });

  const disconnect = () =>
    banner.runAction('The connection couldn’t be removed', async () => {
      const ok = await confirm({
        title: 'Disconnect from Home Assistant?',
        message:
          'PairBasket will forget the address and access token. Devices stay linked to their Home Assistant devices.',
        confirmLabel: 'Disconnect',
        destructive: true,
      });
      if (!ok) return;
      await remove.mutateAsync();
      setUrl('');
      setToken('');
      banner.setMessage('Disconnected from Home Assistant. Devices stay linked to their Home Assistant devices.');
    });

  const cancel = () => {
    setUrl(status.url ?? '');
    setToken('');
    setEditing(false);
  };

  if (connected && !editing) {
    return (
      <SettingsGroup title="Connection">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
          <p className="flex min-w-0 items-center gap-2 text-soft">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-brand-500" />
            <span className="min-w-0 truncate">
              Connected to <span className="font-mono text-control">{status.url}</span>
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <TextButton disabled={testing} onClick={() => void test({})}>
              {testing ? 'Testing…' : 'Test connection'}
            </TextButton>
            <TextButton onClick={() => setEditing(true)}>Change</TextButton>
            <TextButton tone="muted" disabled={remove.isPending} onClick={() => void disconnect()}>
              Disconnect
            </TextButton>
          </div>
        </div>
        <p className="text-muted">PairBasket reads Home Assistant’s devices only when you match or link them.</p>
      </SettingsGroup>
    );
  }

  return (
    <SettingsGroup title="Connection">
      <p className="text-soft leading-relaxed">
        Connect to Home Assistant to pick a device’s Home Assistant device from a list, and to match all your devices at
        once.
      </p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend && !save.isPending) void submit();
        }}>
        <Field htmlFor={`${id}-url`} label="Address">
          <TextInput
            id={`${id}-url`}
            value={url}
            inputMode="url"
            autoComplete="off"
            placeholder="http://homeassistant.local:8123"
            aria-invalid={url.trim() !== '' && typedUrl === null}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
        <Field htmlFor={`${id}-token`} label="Long-lived access token">
          <TextInput
            id={`${id}-token`}
            type="password"
            value={token}
            autoComplete="off"
            placeholder={keepsToken ? 'Saved. Leave blank to keep it.' : ''}
            aria-describedby={`${id}-token-note`}
            onChange={(e) => setToken(e.target.value)}
          />
          <p id={`${id}-token-note`} className="mt-1 text-muted">
            In Home Assistant, open your profile, then <strong>Security</strong>, and create a long-lived access token.
            Create it as an administrator to match Z-Wave devices by their code too: only an administrator may read
            Z-Wave JS’s SmartStart list, where Home Assistant keeps those codes. It’s kept on the PairBasket server,
            never in backups, and never shown again.
            {typedUrl?.startsWith('http://') &&
              ' Over http://, it goes to Home Assistant unencrypted: fine on your own network, but use https:// across one you don’t trust.'}
          </p>
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={!canSend || save.isPending}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
          <Button
            disabled={!canSend || testing || save.isPending}
            onClick={() => void test({ url, token: token.trim() || undefined })}>
            {testing ? 'Testing…' : 'Test'}
          </Button>
          {connected && <Button onClick={cancel}>Cancel</Button>}
        </div>
      </form>
    </SettingsGroup>
  );
}
