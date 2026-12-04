import { BookOpen, KeyRound } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { Button, buttonClass } from '../Button.js';
import { Panel } from '../Card.js';
import { useConfirm } from '../Confirm.js';
import { CopyField } from '../CopyField.js';
import { Notice } from '../Notice.js';
import type { Banner } from './useBanner.js';
import { useUpdateSettings } from '../../lib/mutations.js';
import { useServerSettings } from '../../lib/queries.js';

/**
 * Settings › API key: the server's own key (made, rotated, shown once), locking this browser,
 * and the API documentation.
 */
export function ApiKeySection({ banner }: { banner: Banner }) {
  const confirm = useConfirm();
  const updateSettings = useUpdateSettings();
  const { data: settings } = useServerSettings();
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  const rotate = async () => {
    if (
      settings?.hasApiKey &&
      !(await confirm({
        title: 'Rotate the API key?',
        message:
          'Scripts using it stop working until given the new one, and every browser is signed out. Connected phones and tablets keep working.',
        confirmLabel: 'Rotate key',
        destructive: true,
      }))
    ) {
      return;
    }
    void banner.runAction('Could not generate a key', async () => {
      const next = await updateSettings.mutateAsync({ rotateApiKey: true });
      setRevealedKey(next.apiKey ?? null);
    });
  };

  const lock = () =>
    banner.runAction('Could not sign out', async () => {
      await api.lock();
      window.location.reload();
    });

  return (
    <div className="space-y-4 text-xs">
      <Panel className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-56">
            <div className="font-semibold text-sm flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-brand-500" />
              Your key
            </div>
            <div className="text-muted">
              Scripts send it as <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>. With{' '}
              <code className="font-mono">AUTH_MODE=apikey</code>, browsers ask for it too.
            </div>
          </div>
          <Button
            onClick={() => void rotate()}
            disabled={updateSettings.isPending}
            variant="secondary"
            size="sm"
            className="shrink-0">
            <KeyRound className="w-3.5 h-3.5" />
            <span>{settings?.hasApiKey ? 'Rotate key' : 'Generate key'}</span>
          </Button>
        </div>

        {settings?.hasApiKey && settings.authMode === 'none' && (
          <Notice tone="warning">
            <strong>This key is not being enforced.</strong> With <code className="font-mono">AUTH_MODE=none</code> the
            API stays open to anyone who can reach this port, with or without the key. Set{' '}
            <code className="font-mono">AUTH_MODE=apikey</code> on the container to require it, or{' '}
            <code className="font-mono">AUTH_MODE=proxy</code> if a reverse proxy already authenticates for you.
          </Notice>
        )}

        {revealedKey ? (
          <div className="space-y-1">
            <div className="text-muted">Copy it now: it isn’t shown again.</div>
            <CopyField label="API key" value={revealedKey} />
          </div>
        ) : settings?.hasApiKey ? (
          <div className="text-muted">
            A key is set. It’s shown once, when it’s made; <strong>Rotate key</strong> makes a new one.
          </div>
        ) : null}

        {settings?.authMode === 'apikey' && (
          <Button onClick={() => void lock()} variant="secondary" size="sm">
            Lock this browser
          </Button>
        )}
      </Panel>
      <Panel className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <div className="font-semibold text-sm flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-brand-500" />
            OpenAPI 3.1 Documentation
          </div>
          <div className="text-muted">
            The interactive reference, and the machine-readable spec to generate a client from.
          </div>
        </div>
        <div className="flex gap-2">
          <a
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: 'primary', size: 'sm' })}>
            Open /api/docs
          </a>
          <a
            href="/api/v1/openapi.json"
            target="_blank"
            rel="noreferrer"
            className={`${buttonClass({ size: 'sm' })} font-mono`}>
            openapi.json
          </a>
        </div>
      </Panel>
    </div>
  );
}
