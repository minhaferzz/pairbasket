import type { ReactNode } from 'react';
import { cx } from '../lib/cx.js';
import { panelClass } from './Card.js';
import { Code } from './CodeBlock.js';

export interface Param {
  name: string;
  /** Its type and limits, as a developer reads them: "string, up to 150", `"skip" | "overwrite"`. */
  type: string;
  required?: boolean;
  /** What it does; a line or two. */
  description: ReactNode;
}

/**
 * An API's parameters or fields, one per row: name, type and whether it's required on the first
 * line, what it does below. Stacked rather than in columns, so it reads on a phone too.
 */
export function ParamTable({ title, params }: { title: string; params: Param[] }) {
  return (
    <div className="space-y-1.5">
      <h5 className="font-semibold text-soft">{title}</h5>
      <dl className={cx(panelClass, 'divide-y divide-line')}>
        {params.map((p, i) => (
          <div key={`${i}-${p.name}`} className="px-3 py-2 space-y-0.5">
            <dt className="flex flex-wrap items-baseline gap-x-2">
              <Code>
                <span className="font-semibold text-control">{p.name}</span>
              </Code>
              <span className="font-mono text-[11px] text-muted">{p.type}</span>
              {p.required && (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">required</span>
              )}
            </dt>
            <dd className="text-muted leading-relaxed">{p.description}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
