import type { ReactNode } from 'react';
import { cx } from '../../lib/cx.js';
import { cardClass } from '../Card.js';

/** A titled card within a Settings section: Automatic backups, Z-Wave JS UI. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={cx(cardClass, 'p-4 space-y-3')}>
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
    </section>
  );
}
