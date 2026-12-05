import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copyText } from '../lib/clipboard.js';
import { cx } from '../lib/cx.js';
import { Button } from './Button.js';

/** A small Copy button that says Copied (or Couldn’t copy) for two seconds after a click. */
export function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
  const [state, setState] = useState<'copied' | 'failed' | null>(null);

  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <Button
      aria-label={`Copy ${label.toLowerCase()}`}
      onClick={async () => setState((await copyText(value)) ? 'copied' : 'failed')}
      variant="secondary"
      size="sm"
      className={cx('shrink-0', className)}>
      {state === 'copied' ? <Check className="w-3.5 h-3.5 text-brand-600" /> : <Copy className="w-3.5 h-3.5" />}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : 'Copy'}</span>
    </Button>
  );
}
