import { ApiClientError } from '@pairbasket/shared';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { BrandMark } from './BrandMark.js';
import { Button } from './Button.js';
import { Notice } from './Notice.js';
import { TextInput } from './Field.js';

interface UnlockScreenProps {
  onUnlocked: () => void;
}

export function UnlockScreen({ onUnlocked }: UnlockScreenProps) {
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = apiKey.trim();
    if (!key) return;
    setBusy(true);
    setError(null);
    try {
      await api.unlock(key);
      onUnlocked();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 429) {
        setError('Too many failed attempts. Wait a few minutes and try again.');
      } else if (err instanceof ApiClientError && err.status === 401) {
        setError('That API key is not correct.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not reach PairBasket.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm bg-surface border border-line rounded-2xl p-6 shadow-xl space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-xs bg-brand-600">
            <BrandMark className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-semibold text-sm leading-tight tracking-tight">PairBasket</h1>
            <p className="text-xs text-muted leading-tight">Locked</p>
          </div>
        </div>

        <p className="text-xs text-soft">
          Enter this server’s API key. It is stored as a browser session, so you only need to do this once per device.
        </p>

        <div>
          <label htmlFor="pairbasket-api-key" className="block text-xs font-medium mb-1">
            API key
          </label>
          <TextInput
            id="pairbasket-api-key"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="pb_..."
            className="text-xs font-mono"
          />
        </div>

        {error && <Notice>{error}</Notice>}

        <Button type="submit" disabled={busy || !apiKey.trim()} variant="primary" block>
          <KeyRound className="w-3.5 h-3.5" />
          <span>{busy ? 'Unlocking...' : 'Unlock'}</span>
        </Button>

        <p className="text-[11px] text-muted">
          Lost the key? Set <code className="font-mono">API_KEY</code> on the container to a new value and restart — it
          overrides whatever is stored.
        </p>
      </form>
    </div>
  );
}
