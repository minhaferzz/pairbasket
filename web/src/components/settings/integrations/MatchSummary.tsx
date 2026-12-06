import type { ReactNode } from 'react';
import { plural } from '@pairbasket/shared';

/**
 * Compact summary strip at the top of the Match & sync workspace: PairBasket link progress,
 * Home Assistant device totals (with quiet pending SmartStart count), and Refresh action.
 */
export function MatchSummary({
  devices,
  linked,
  haDevices,
  haWithCodes,
  ignored = 0,
  pendingZwaveCodes = 0,
  action,
}: {
  devices: number;
  linked: number;
  haDevices: number;
  /** Can have codes, ignored ones left out. */
  haWithCodes: number;
  /** Set aside on the matching screen. */
  ignored?: number;
  /** Unlinked, non-ignored Home Assistant devices that have a Z-Wave SmartStart DSK. */
  pendingZwaveCodes?: number;
  action?: ReactNode;
}) {
  const left = devices - linked;
  const parts = [
    left === 0 ? 'Every device here is linked' : `${left} left to link`,
    `${haDevices} in HA (${haWithCodes} eligible)`,
    pendingZwaveCodes > 0 ? plural(pendingZwaveCodes, 'Z-Wave code') : null,
    ignored > 0 ? `${ignored} ignored` : null,
  ].filter(Boolean);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold tabular-nums">
          {linked} of {plural(devices, 'device')} linked
        </span>
        {action && <div className="shrink-0">{action}</div>}
      </div>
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
      <p className="text-muted tabular-nums">{parts.join(' · ')}</p>
    </div>
  );
}
