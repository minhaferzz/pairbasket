import {
  HOME_ASSISTANT_SOURCE,
  externalIdFor,
  HOME_ASSISTANT_FILL_LABELS,
  describeHomeAssistantFill,
  deviceTitle,
  homeAssistantFill,
  plural,
  type Area,
  type Device,
  type HomeAssistantDevice,
  type HomeAssistantFill as Fill,
  type HomeAssistantFillItem,
} from '@pairbasket/shared';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { useCreateArea, useFillFromHomeAssistant } from '../../../lib/mutations.js';
import { cx } from '../../../lib/cx.js';
import { Button } from '../../Button.js';
import { Checkbox, CheckboxLabel } from '../../Checkbox.js';
import { RowText, listRowClass } from './MatchRow.js';
import type { Banner } from '../useBanner.js';

interface Row {
  device: Device;
  fill: Fill;
}

/** A device's blanks to fill, with its new area when those are being added. */
const itemsOf = ({ fill }: Row, addAreas: boolean): HomeAssistantFillItem[] =>
  addAreas && fill.newArea ? [...fill.items, { field: 'area', value: `${fill.newArea} (new area)` }] : fill.items;

/**
 * Integrated inside the Linked tab of the Match & sync workspace: shows a compact banner when
 * any linked device has empty manufacturer, model, serial number or area that its Home Assistant
 * device can fill, expanding inline with a preview and one-click fill.
 */
export function HomeAssistantFillPanel({
  banner,
  devices,
  areas,
  haDevices,
}: {
  banner: Banner;
  devices: Device[];
  areas: Area[];
  haDevices: HomeAssistantDevice[];
}) {
  const fillNow = useFillFromHomeAssistant();
  const createArea = useCreateArea();
  const [open, setOpen] = useState(false);
  const [addAreas, setAddAreas] = useState(false);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const haById = new Map(haDevices.map((ha) => [ha.id, ha]));
  const rows: Row[] = [];
  for (const device of devices) {
    const ha = haById.get(externalIdFor(device, HOME_ASSISTANT_SOURCE) ?? '');
    if (!ha) continue;
    const fill = homeAssistantFill(device, ha, areas);
    if (fill.items.length || fill.newArea) rows.push({ device, fill });
  }
  if (rows.length === 0) return null;

  const fillable = rows.filter((row) => itemsOf(row, addAreas).length > 0);
  const selected = fillable.filter((row) => !unticked.has(row.device.id));
  const newAreas = [
    ...new Map(rows.flatMap(({ fill }) => (fill.newArea ? [[fill.newArea.toLowerCase(), fill.newArea]] : []))).values(),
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
    banner.runAction('The devices couldn’t be filled in', async () => {
      setBusy(true);
      try {
        const made = new Map<string, string>();
        if (addAreas) {
          for (const { fill } of selected) {
            const key = fill.newArea?.toLowerCase();
            if (!fill.newArea || !key || made.has(key)) continue;
            made.set(key, (await createArea.mutateAsync(fill.newArea)).id);
          }
        }
        const done = await fillNow.mutateAsync(
          selected.map(({ device, fill }) => {
            const areaId = fill.newArea ? made.get(fill.newArea.toLowerCase()) : undefined;
            return { id: device.id, changes: { ...fill.changes, ...(areaId ? { areaId } : {}) } };
          })
        );
        setOpen(false);
        banner.setMessage(
          `Filled in ${plural(done, 'device')} from Home Assistant` +
            (made.size ? `, and added ${plural(made.size, 'area')}.` : '.')
        );
      } finally {
        setBusy(false);
      }
    });

  return (
    <div className="space-y-3 rounded-xl border border-brand-500/35 bg-brand-500/5 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-control">
            {plural(rows.length, 'linked device has', 'linked devices have')} empty fields Home Assistant can fill
          </p>
          <p className="text-muted">Only empty manufacturer, model, serial number or area are filled.</p>
        </div>
        <Button size="sm" variant={open ? 'secondary' : 'primary'} onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide preview' : 'Review & fill'}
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
                aria-label="Select all fillable devices"
                checked={selected.length === 0 ? false : selected.length === fillable.length ? true : 'mixed'}
                disabled={fillable.length === 0}
                onChange={() =>
                  tick(
                    fillable.map((r) => r.device.id),
                    selected.length !== fillable.length
                  )
                }
              />
              <span>
                Device and what it gets
                {selected.length > 0 && (
                  <span className="ml-1.5 text-brand-600 dark:text-brand-400">({selected.length} selected)</span>
                )}
              </span>
            </li>
            {rows.map((row) => {
              const items = itemsOf(row, addAreas);
              const title = deviceTitle(row.device);
              const details = items.length
                ? describeHomeAssistantFill(items)
                : `${HOME_ASSISTANT_FILL_LABELS.area}: ${row.fill.newArea} isn’t an area in PairBasket yet`;
              return (
                <li key={row.device.id} className={cx(listRowClass, items.length === 0 && 'text-muted')}>
                  <Checkbox
                    checked={items.length > 0 && !unticked.has(row.device.id)}
                    disabled={items.length === 0}
                    aria-label={`Select ${title}`}
                    onChange={(e) => tick([row.device.id], e.target.checked)}
                  />
                  <RowText name={title} details={details} />
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end">
            <Button size="sm" variant="primary" disabled={selected.length === 0 || busy} onClick={() => void run()}>
              <Download aria-hidden="true" className="size-3.5" />
              {busy ? 'Filling…' : selected.length ? `Fill ${plural(selected.length, 'device')}` : 'Fill'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
