import type { ReactNode } from 'react';
import { plural } from '@pairbasket/shared';
import { cx } from '../../../lib/cx.js';
import { panelClass } from '../../Card.js';
import { MATCH_SIDES, sideLabelClass } from './MatchRow.js';

/** One side of the summary: its name, a big number, and what's under it. */
function Side({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <h4 className={sideLabelClass}>{name}</h4>
      {children}
    </div>
  );
}

const Figure = ({ value, children }: { value: number; children: ReactNode }) => (
  <p className="flex flex-wrap items-baseline gap-x-1.5 text-soft">
    <span className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">{value}</span>
    {children}
  </p>
);

/**
 * The top of the matching screen: how far linking has got on PairBasket's side, with a bar that
 * fills as devices are linked, and how many devices Home Assistant has, and how many of those
 * can have a pairing code. What's left to do is counted on the tabs below it.
 */
export function MatchSummary({
  devices,
  linked,
  haDevices,
  haWithCodes,
  ignored = 0,
}: {
  devices: number;
  linked: number;
  haDevices: number;
  /** Can have codes, ignored ones left out. */
  haWithCodes: number;
  /** Set aside on the matching screen. */
  ignored?: number;
}) {
  const left = devices - linked;
  return (
    // The container is the panel; its grid goes side by side once the panel is wide enough.
    <div className={cx(panelClass, '@container p-4')}>
      <div className="grid gap-4 @md:grid-cols-2 @md:gap-8">
        <Side name={MATCH_SIDES.here}>
          <Figure value={linked}>of {plural(devices, 'device')} linked</Figure>
          <div
            role="progressbar"
            aria-label="Devices linked to Home Assistant"
            aria-valuemin={0}
            aria-valuemax={devices}
            aria-valuenow={linked}
            className="h-1.5 overflow-hidden rounded-full bg-line">
            <div
              className="h-full rounded-full bg-brand-500 transition-[width] duration-500"
              style={{ width: `${devices ? (linked / devices) * 100 : 0}%` }}
            />
          </div>
          <p className="text-muted">
            {left === 0 ? 'Every device here is linked.' : `${plural(left, 'device')} left to link.`}
          </p>
        </Side>
        <Side name={MATCH_SIDES.there}>
          <Figure value={haDevices}>{haDevices === 1 ? 'device' : 'devices'}</Figure>
          <p className="text-muted">
            {haWithCodes} can have codes (Matter, Z-Wave, HomeKit){ignored > 0 ? `, besides ${ignored} ignored` : ''}.
          </p>
        </Side>
      </div>
    </div>
  );
}
