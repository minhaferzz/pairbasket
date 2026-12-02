import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copyText } from '../lib/clipboard.js';

/** A value to type elsewhere (an address, a code, a key), with a button that copies it. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'copied' | 'failed' | null>(null);

  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <div className="flex items-center gap-2 p-2 rounded-lg bg-slate-50 dark:bg-night-800 border border-slate-200 dark:border-night-700">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-slate-500 dark:text-slate-400">{label}</div>
        <code className="block font-mono text-[11px] break-all select-all text-slate-700 dark:text-slate-300">
          {value}
        </code>
      </div>
      <button
        type="button"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={async () => setState((await copyText(value)) ? 'copied' : 'failed')}
        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-night-700 bg-white dark:bg-night-850 font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
      >
        {state === 'copied' ? <Check className="w-3.5 h-3.5 text-brand-600" /> : <Copy className="w-3.5 h-3.5" />}
        <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : 'Copy'}</span>
      </button>
    </div>
  );
}
