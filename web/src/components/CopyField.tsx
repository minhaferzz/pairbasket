import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copyText } from '../lib/clipboard.js';
import { Button } from './Button.js';

/** A value to type elsewhere (an address, a code, a key), with a button that copies it. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'copied' | 'failed' | null>(null);

  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <div className="flex items-center gap-2 p-2 rounded-lg bg-field border border-line">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-muted">{label}</div>
        <code className="block font-mono text-[11px] break-all select-all text-slate-700 dark:text-slate-300">
          {value}
        </code>
      </div>
      <Button
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={async () => setState((await copyText(value)) ? 'copied' : 'failed')}
        variant="secondary"
        size="sm"
        className="shrink-0">
        {state === 'copied' ? <Check className="w-3.5 h-3.5 text-brand-600" /> : <Copy className="w-3.5 h-3.5" />}
        <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : 'Copy'}</span>
      </Button>
    </div>
  );
}
