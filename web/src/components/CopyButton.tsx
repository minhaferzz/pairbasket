import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copyText } from '../lib/clipboard.js';
import { cx } from '../lib/cx.js';
import { Button, IconButton } from './Button.js';

/**
 * A small Copy button that says Copied (or Couldn’t copy) for two seconds after a click.
 * `iconOnly` draws just its icon, beside the text it copies, which turns to a tick once copied.
 */
export function CopyButton({
  value,
  label,
  className,
  iconOnly = false,
}: {
  value: string;
  label: string;
  className?: string;
  iconOnly?: boolean;
}) {
  const [state, setState] = useState<'copied' | 'failed' | null>(null);

  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => setState((await copyText(value)) ? 'copied' : 'failed');

  if (iconOnly) {
    return (
      <IconButton
        label={state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : `Copy ${label.toLowerCase()}`}
        tone="brand"
        size="sm"
        onClick={() => void copy()}
        className={className}>
        {state === 'copied' ? (
          <Check aria-hidden="true" className="w-3.5 h-3.5 text-brand-600" />
        ) : (
          <Copy aria-hidden="true" className="w-3.5 h-3.5" />
        )}
      </IconButton>
    );
  }

  return (
    <Button
      aria-label={`Copy ${label.toLowerCase()}`}
      onClick={() => void copy()}
      variant="secondary"
      size="sm"
      className={cx('shrink-0', className)}>
      {state === 'copied' ? <Check className="w-3.5 h-3.5 text-brand-600" /> : <Copy className="w-3.5 h-3.5" />}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : 'Copy'}</span>
    </Button>
  );
}
