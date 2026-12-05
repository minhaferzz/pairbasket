import type { ReactNode } from 'react';
import { cx } from '../../../lib/cx.js';
import { cardClass } from '../../Card.js';
import { Chip } from '../../Chip.js';

/** One API endpoint in a reference: its method and path as the heading, a summary, then its details. */
export function EndpointGroup({
  id,
  method,
  path,
  summary,
  children,
}: {
  /** For links that jump to it. */
  id?: string;
  method: 'GET' | 'POST';
  path: string;
  summary: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={`${method} ${path}`} className={cx(cardClass, 'p-4 space-y-4 scroll-mt-20')}>
      <div className="space-y-1">
        <h4 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          <Chip tone="brand">{method}</Chip>
          <code className="font-mono break-all">{path}</code>
        </h4>
        <p className="text-soft leading-relaxed">{summary}</p>
      </div>
      {children}
    </section>
  );
}
