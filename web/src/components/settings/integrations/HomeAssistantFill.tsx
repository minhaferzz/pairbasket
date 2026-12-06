import {
  HOME_ASSISTANT_SOURCE,
  externalIdFor,
  HOME_ASSISTANT_DIFF_LABELS,
  HOME_ASSISTANT_FILL_LABELS,
  describeHomeAssistantDiff,
  describeHomeAssistantFill,
  deviceTitle,
  homeAssistantDiff,
  homeAssistantFill,
  plural,
  type Area,
  type Device,
  type HomeAssistantDevice,
} from '@pairbasket/shared';
import { Download, RefreshCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useCreateArea, useFillFromHomeAssistant } from '../../../lib/mutations.js';
import { cx } from '../../../lib/cx.js';
import { Button } from '../../Button.js';
import { Checkbox, CheckboxLabel } from '../../Checkbox.js';
import { RowText, listRowClass } from './MatchRow.js';
import type { Banner } from '../useBanner.js';

interface BatchRow {
  device: Device;
  newArea: string | null;
  readyCount: number;
  details: (addAreas: boolean) => string;
  changes: (newAreaId?: string) => Record<string, unknown>;
}

interface BatchPanelProps {
  banner: Banner;
  rows: BatchRow[];
  tone: 'brand' | 'neutral';
  heading: string;
  subheading: string;
  openLabel: string;
  selectAllLabel: string;
  headerColumnLabel: string;
  checkboxPrefix: string;
  actionIcon: ReactNode;
  idleLabel: string;
  busyLabel: string;
  applyLabel: (count: number) => string;
  errorPrefix: string;
  partialVerb: string;
  successLabel: (done: number) => string;
}

/**
 * Shared collapsible batch-update card inside the Linked tab: previews per-device changes from
 * Home Assistant, optionally creates missing PairBasket areas, and applies selected updates.
 */
function HomeAssistantBatchPanel({
  banner,
  rows,
  tone,
  heading,
  subheading,
  openLabel,
  selectAllLabel,
  headerColumnLabel,
  checkboxPrefix,
  actionIcon,
  idleLabel,
  busyLabel,
  applyLabel,
  errorPrefix,
  partialVerb,
  successLabel,
}: BatchPanelProps) {
  const fillNow = useFillFromHomeAssistant(partialVerb);
  const createArea = useCreateArea();
  const [open, setOpen] = useState(false);
  const [addAreas, setAddAreas] = useState(false);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  if (rows.length === 0) return null;

  const applicable = rows.filter((row) => row.readyCount > 0 || (addAreas && Boolean(row.newArea)));
  const selected = applicable.filter((row) => !unticked.has(row.device.id));
  const newAreas = [
    ...new Map(rows.flatMap((r) => (r.newArea ? [[r.newArea.toLowerCase(), r.newArea]] : []))).values(),
  ];

  const tick = (ids: string[], on: boolean) =>
    setUnticked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  const run = () =>
    banner.runAction(errorPrefix, async () => {
      setBusy(true);
      try {
        const made = new Map<string, string>();
        if (addAreas) {
          for (const { newArea } of selected) {
            const key = newArea?.toLowerCase();
            if (!newArea || !key || made.has(key)) continue;
            made.set(key, (await createArea.mutateAsync(newArea)).id);
          }
        }
        const done = await fillNow.mutateAsync(
          selected.map((row) => {
            const areaId = row.newArea ? made.get(row.newArea.toLowerCase()) : undefined;
            return { id: row.device.id, changes: row.changes(areaId) };
          })
        );
        setOpen(false);
        banner.setMessage(
          `${successLabel(done)} from Home Assistant` + (made.size ? `, and added ${plural(made.size, 'area')}.` : '.')
        );
      } finally {
        setBusy(false);
      }
    });

  const wrapperClass =
    tone === 'brand'
      ? 'space-y-3 rounded-xl border border-brand-500/35 bg-brand-500/5 p-3.5'
      : 'space-y-3 rounded-xl border border-line bg-subtle p-3.5';

  return (
    <div className={wrapperClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-control">{heading}</p>
          <p className="text-muted">{subheading}</p>
        </div>
        <Button
          size="sm"
          variant={tone === 'brand' ? (open ? 'secondary' : 'primary') : 'secondary'}
          onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide preview' : openLabel}
        </Button>
      </div>

      {open && (
        <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3">
          {newAreas.length > 0 && (
            <CheckboxLabel checked={addAreas} onChange={setAddAreas}>
              Also add {newAreas.length === 1 ? 'an area' : 'areas'} PairBasket doesn’t have yet: {newAreas.join(', ')}
            </CheckboxLabel>
          )}
          <ul className="divide-y divide-line rounded-lg border border-line bg-field">
            <li className={cx(listRowClass, 'bg-subtle text-[11px] font-semibold uppercase tracking-wide text-muted')}>
              <Checkbox
                aria-label={selectAllLabel}
                checked={selected.length === 0 ? false : selected.length === applicable.length ? true : 'mixed'}
                disabled={applicable.length === 0}
                onChange={() =>
                  tick(
                    applicable.map((r) => r.device.id),
                    selected.length !== applicable.length
                  )
                }
              />
              <span>
                {headerColumnLabel}
                {selected.length > 0 && (
                  <span className="ml-1.5 text-brand-600 dark:text-brand-400">({selected.length} selected)</span>
                )}
              </span>
            </li>
            {rows.map((row) => {
              const ready = row.readyCount > 0 || (addAreas && Boolean(row.newArea));
              const title = deviceTitle(row.device);
              return (
                <li key={row.device.id} className={cx(listRowClass, !ready && 'text-muted')}>
                  <Checkbox
                    checked={ready && !unticked.has(row.device.id)}
                    disabled={!ready}
                    aria-label={`${checkboxPrefix} ${title}`}
                    onChange={(e) => tick([row.device.id], e.target.checked)}
                  />
                  <RowText name={title} details={row.details(addAreas)} />
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end">
            <Button size="sm" variant="primary" disabled={selected.length === 0 || busy} onClick={() => void run()}>
              {actionIcon}
              {busy ? busyLabel : selected.length ? applyLabel(selected.length) : idleLabel}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

interface LinkedProps {
  banner: Banner;
  devices: Device[];
  areas: Area[];
  haDevices: HomeAssistantDevice[];
}

/**
 * Integrated inside the Linked tab of the Match & sync workspace: shows a compact banner when
 * any linked device has empty manufacturer, model, serial number or area that its Home Assistant
 * device can fill, expanding inline with a preview and one-click fill.
 */
export function HomeAssistantFillPanel({ banner, devices, areas, haDevices }: LinkedProps) {
  const haById = new Map(haDevices.map((ha) => [ha.id, ha]));
  const rows: BatchRow[] = [];
  for (const device of devices) {
    const ha = haById.get(externalIdFor(device, HOME_ASSISTANT_SOURCE) ?? '');
    if (!ha) continue;
    const fill = homeAssistantFill(device, ha, areas);
    if (!fill.items.length && !fill.newArea) continue;
    rows.push({
      device,
      newArea: fill.newArea,
      readyCount: fill.items.length,
      details: (addAreas) => {
        const items =
          addAreas && fill.newArea
            ? [...fill.items, { field: 'area' as const, value: `${fill.newArea} (new area)` }]
            : fill.items;
        return items.length
          ? describeHomeAssistantFill(items)
          : `${HOME_ASSISTANT_FILL_LABELS.area}: ${fill.newArea} isn’t an area in PairBasket yet`;
      },
      changes: (areaId) => ({ ...fill.changes, ...(areaId ? { areaId } : {}) }),
    });
  }

  return (
    <HomeAssistantBatchPanel
      banner={banner}
      rows={rows}
      tone="brand"
      heading={`${plural(rows.length, 'linked device has', 'linked devices have')} empty fields Home Assistant can fill`}
      subheading="Only empty manufacturer, model, serial number or area are filled."
      openLabel="Review & fill"
      selectAllLabel="Select all fillable devices"
      headerColumnLabel="Device and what it gets"
      checkboxPrefix="Select"
      actionIcon={<Download aria-hidden="true" className="size-3.5" />}
      idleLabel="Fill"
      busyLabel="Filling…"
      applyLabel={(n) => `Fill ${plural(n, 'device')}`}
      errorPrefix="The devices couldn’t be filled in"
      partialVerb="Filled in"
      successLabel={(n) => `Filled in ${plural(n, 'device')}`}
    />
  );
}

/**
 * Opt-in panel inside the Linked tab: surfaces linked devices whose name or area in Home Assistant
 * differs from PairBasket, collapsed by default so nothing is ever overwritten silently.
 */
export function HomeAssistantDriftPanel({ banner, devices, areas, haDevices }: LinkedProps) {
  const haById = new Map(haDevices.map((ha) => [ha.id, ha]));
  const rows: BatchRow[] = [];
  for (const device of devices) {
    const ha = haById.get(externalIdFor(device, HOME_ASSISTANT_SOURCE) ?? '');
    if (!ha) continue;
    const diff = homeAssistantDiff(device, ha, areas);
    if (!diff.items.length && !diff.newArea) continue;
    rows.push({
      device,
      newArea: diff.newArea,
      readyCount: diff.items.length,
      details: (addAreas) => {
        const items =
          addAreas && diff.newArea
            ? [...diff.items, { field: 'area' as const, from: diff.fromArea ?? '', to: `${diff.newArea} (new area)` }]
            : diff.items;
        return items.length
          ? describeHomeAssistantDiff(items)
          : `${HOME_ASSISTANT_DIFF_LABELS.area}: ${diff.newArea} isn’t an area in PairBasket yet`;
      },
      changes: (areaId) => ({ ...diff.changes, ...(areaId ? { areaId } : {}) }),
    });
  }

  return (
    <HomeAssistantBatchPanel
      banner={banner}
      rows={rows}
      tone="neutral"
      heading={`${plural(rows.length, 'linked device changed', 'linked devices changed')} in Home Assistant`}
      subheading="Names or areas differ from PairBasket. Review before updating."
      openLabel="Review changes"
      selectAllLabel="Select all changed devices"
      headerColumnLabel="Device and what changes"
      checkboxPrefix="Update"
      actionIcon={<RefreshCw aria-hidden="true" className="size-3.5" />}
      idleLabel="Update"
      busyLabel="Updating…"
      applyLabel={(n) => `Update ${plural(n, 'device')}`}
      errorPrefix="The devices couldn’t be updated"
      partialVerb="Updated"
      successLabel={(n) => `Updated ${plural(n, 'device')}`}
    />
  );
}
