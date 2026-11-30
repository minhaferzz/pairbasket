import { KeyRound, QrCode } from 'lucide-react';
import { useState } from 'react';
import { api, ApiClientError } from '../lib/api.js';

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
        setError(err instanceof Error ? err.message : 'Could not reach the vault.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm bg-white dark:bg-[#121826] border border-slate-200 dark:border-[#263148] rounded-2xl p-6 shadow-xl space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-xs bg-gradient-to-br from-blue-600 to-cyan-500">
            <QrCode className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-semibold text-sm leading-tight tracking-tight">MatterVault</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-tight">
              This vault is locked
            </p>
          </div>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300">
          Enter the API key for this vault. It is stored as a browser session, so you only need
          to do this once per device.
        </p>

        <div>
          <label htmlFor="mattervault-api-key" className="block text-xs font-medium mb-1">
            API key
          </label>
          <input
            id="mattervault-api-key"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="mv_..."
            className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={busy || !apiKey.trim()}
          className="w-full px-4 py-2.5 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <KeyRound className="w-3.5 h-3.5" />
          <span>{busy ? 'Unlocking...' : 'Unlock vault'}</span>
        </button>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Lost the key? Set <code className="font-mono">API_KEY</code> on the container to a new
          value and restart — it overrides whatever is stored.
        </p>
      </form>
    </div>
  );
}
