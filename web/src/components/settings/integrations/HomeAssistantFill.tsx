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
import { Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useCreateArea, useUpdateDevice } from '../../../lib/mutations.js';
import { useAreaList, useDeviceList, useHomeAssistantDevices } from '../../../lib/queries.js';
import { cx } from '../../../lib/cx.js';
import { Button, TextButton } from '../../Button.js';
import { Checkbox, CheckboxLabel } from '../../Checkbox.js';
import { Notice } from '../../Notice.js';
import { SettingsGroup } from '../SettingsGroup.js';
import { RowText, TabList, listRowClass, sideLabelClass, stickyFooterClass } from './MatchRow.js';
import type { Banner } from '../useBanner.js';

/**
 * Settings › Integrations › Home Assistant › Fill blanks: the linked devices whose empty
 * manufacturer, model, serial number or area their Home Assistant device can fill, each showing
 * what it would get. Nothing changes until **Fill N devices**, and only empty fields are filled.
 * Areas PairBasket doesn't have are added only when that's ticked.
 */
export function HomeAssistantFill({ banner, onDone }: { banner: Banner; onDone: () => void }) {
  const devices = useDeviceList();
  const areas = useAreaList();
  const query = useHomeAssistantDevices();

  return (
    <SettingsGroup
      title="Fill blanks from Home Assistant"
      action={
        query.data && (
          <TextButton
            tone="muted"
            title="Read Home Assistant’s devices again"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}>
            <RefreshCw aria-hidden="true" className={cx('size-3.5', query.isFetching && 'animate-spin')} />
            {query.isFetching ? 'Refreshing…' : 'Refresh'}
          </TextButton>
        )
      }>
      {query.isPending ? (
        <p className="text-muted">Reading Home Assistant’s devices…</p>
      ) : query.error ? (
        <div className="space-y-3">
          <Notice>{query.error.message || 'Home Assistant’s devices couldn’t be read.'}</Notice>
          <div className="flex gap-2">
            <Button onClick={() => void query.refetch()}>Try again</Button>
            <Button onClick={onDone}>Back</Button>
          </div>
        </div>
      ) : (
        <FillList banner={banner} devices={devices} areas={areas} haDevices={query.data.devices} onDone={onDone} />
      )}
    </SettingsGroup>
  );
}

interface Row {
  device: Device;
  fill: Fill;
}

/** A device's blanks to fill, with its new area when those are being added. */
const itemsOf = ({ fill }: Row, addAreas: boolean): HomeAssistantFillItem[] =>
  addAreas && fill.newArea ? [...fill.items, { field: 'area', value: `${fill.newArea} (new area)` }] : fill.items;

function FillList({
  banner,
  devices,
  areas,
  haDevices,
  onDone,
}: {
  banner: Banner;
  devices: Device[];
  areas: Area[];
  haDevices: HomeAssistantDevice[];
  onDone: () => void;
}) {
  const update = useUpdateDevice();
  const createArea = useCreateArea();
  const [addAreas, setAddAreas] = useState(false);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  // Worked out from the devices as they are now, so a filled device drops off the list.
  const haById = new Map(haDevices.map((ha) => [ha.id, ha]));
  const rows: Row[] = [];
  for (const device of devices) {
    const ha = haById.get(externalIdFor(device, HOME_ASSISTANT_SOURCE) ?? '');
    if (!ha) continue;
    const fill = homeAssistantFill(device, ha, areas);
    if (fill.items.length || fill.newArea) rows.push({ device, fill });
  }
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
      let done = 0;
      try {
        // The areas to add first, once each, whatever their case.
        const made = new Map<string, string>();
        if (addAreas) {
          for (const { fill } of selected) {
            const key = fill.newArea?.toLowerCase();
            if (!fill.newArea || !key || made.has(key)) continue;
            made.set(key, (await createArea.mutateAsync(fill.newArea)).id);
          }
        }
        for (const { device, fill } of selected) {
          const areaId = fill.newArea ? made.get(fill.newArea.toLowerCase()) : undefined;
          await update.mutateAsync({ id: device.id, changes: { ...fill.changes, ...(areaId ? { areaId } : {}) } });
          done++;
        }
        banner.setMessage(
          `Filled in ${plural(done, 'device')} from Home Assistant` +
            (made.size ? `, and added ${plural(made.size, 'area')}.` : '.')
        );
      } catch (err) {
        if (done) banner.setMessage(`Filled in ${plural(done, 'device')} before it stopped.`);
        throw err;
      } finally {
        setBusy(false);
      }
    });

  return (
    <div className="space-y-3">
      <p className="text-soft leading-relaxed">
        Linked devices with an empty manufacturer, model, serial number or area that their Home Assistant device has.
        Only empty fields are filled: nothing that has a value is changed.
      </p>
      {newAreas.length > 0 && (
        <CheckboxLabel checked={addAreas} onChange={setAddAreas}>
          Also add {newAreas.length === 1 ? 'an area' : 'areas'} PairBasket doesn’t have yet: {newAreas.join(', ')}
        </CheckboxLabel>
      )}
      <TabList
        empty="Nothing to fill: every linked device has these fields, or Home Assistant doesn’t have them either."
        header={
          rows.length > 0 && (
            <li className={cx(listRowClass, 'sticky top-0 z-10 bg-subtle', sideLabelClass)}>
              <Checkbox
                aria-label="Select all"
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
          )
        }>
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
      </TabList>

      <div className={stickyFooterClass}>
        {fillable.length > 0 && (
          <Button variant="primary" disabled={selected.length === 0 || busy} onClick={() => void run()}>
            <Download aria-hidden="true" className="size-3.5" />
            {busy ? 'Filling…' : selected.length ? `Fill ${plural(selected.length, 'device')}` : 'Fill'}
          </Button>
        )}
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}
