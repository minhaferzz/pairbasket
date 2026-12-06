import type { ReactNode } from 'react';
import { cx } from '../../lib/cx.js';
import { cardClass } from '../Card.js';

/**
 * A titled card within a Settings section: Automatic backups, Z-Wave JS UI. `action` goes on the
 * title's line, at the right: a small button for the whole card, such as Refresh.
 */
export function SettingsGroup({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={cx(cardClass, 'p-4 space-y-3')}>
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}
