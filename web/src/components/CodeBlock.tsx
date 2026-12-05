import type { ReactNode } from 'react';
import { cx } from '../lib/cx.js';
import { panelClass } from './Card.js';
import { CopyButton } from './CopyButton.js';

/** A few lines of code or a command, kept as written and scrolled sideways, with a Copy button. */
export function CodeBlock({ label, code }: { label: string; code: string }) {
  return (
    <figure className={cx(panelClass, 'relative')}>
      <figcaption className="sr-only">{label}</figcaption>
      <pre className="overflow-x-auto p-3 pr-24 font-mono text-[11px] leading-relaxed text-control">
        <code>{code}</code>
      </pre>
      <CopyButton label={label} value={code} className="absolute top-2 right-2" />
    </figure>
  );
}

/** A name, value or command within a sentence: `dryRun=true`, `AUTH_MODE=none`. */
export function Code({ children }: { children: ReactNode }) {
  return <code className="font-mono text-[0.95em] wrap-break-word">{children}</code>;
}
