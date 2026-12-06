import {
  HOME_ASSISTANT_FILL_LABELS,
  describeHomeAssistantFill,
  homeAssistantFill,
  plural,
  type FillableDevice,
  type HomeAssistantFill,
} from '@pairbasket/shared';
import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAreaList, useCachedHomeAssistantDevices, useHomeAssistantDevices } from '../lib/queries.js';
import { Button, TextButton } from './Button.js';
import { Notice } from './Notice.js';

/**
 * Inside the Linked to card of a device's Edit dialog: when Home Assistant's devices are already
 * cached, shows an inline strip with what can fill empty manufacturer, model, serial number or
 * area. When not cached yet, offers "Fill blanks from Home Assistant" to fetch on demand.
 */
export function HomeAssistantFillAction({
  haDeviceId,
  draft,
  onFill,
  onCreateArea,
}: {
  haDeviceId: string;
  /** What's in the form now: only its empty fields are filled. */
  draft: FillableDevice;
  onFill: (changes: HomeAssistantFill['changes']) => void;
  /** Makes an area, answering with its id. */
  onCreateArea: (name: string) => Promise<string>;
}) {
  const [open, setOpen] = useState(false);
  const [filled, setFilled] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addingArea, setAddingArea] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const areas = useAreaList();
  const cached = useCachedHomeAssistantDevices();
  const query = useHomeAssistantDevices({ enabled: open && !cached });

  const sourceData = cached ?? query.data;
  const ha = sourceData?.devices.find((d) => d.id === haDeviceId);
  const fill = ha ? homeAssistantFill(draft, ha, areas) : null;

  const addArea = async (name: string) => {
    setError(null);
    setAddingArea(true);
    try {
      const areaId = await onCreateArea(name);
      if (!mounted.current) return;
      onFill({ areaId });
    } catch (err) {
      if (mounted.current) setError(err instanceof Error && err.message ? err.message : 'The area couldn’t be added.');
    } finally {
      if (mounted.current) setAddingArea(false);
    }
  };

  // Cached (or fetched): render the compact inline strip inside the Linked to card.
  if (sourceData) {
    if (!fill) {
      if (!open) return null;
      return (
        <div className="space-y-2 border-t border-line pt-2">
          <p className="text-muted">Its Home Assistant device isn’t there anymore, so there’s nothing to fill.</p>
          <Button size="sm" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
      );
    }

    if (fill.items.length === 0 && !fill.newArea) {
      if (filled) {
        return (
          <p role="status" className="border-t border-line pt-2 text-brand-600 dark:text-brand-400">
            {filled}
          </p>
        );
      }
      if (!open) return null;
      return (
        <div className="space-y-2 border-t border-line pt-2">
          <p className="text-muted">Nothing to fill: Home Assistant has nothing for the empty fields.</p>
          <Button size="sm" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
      );
    }

    return (
      <div className="space-y-2 border-t border-line pt-2">
        {error && <Notice>{error}</Notice>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-0.5">
            {fill.items.length > 0 && (
              <p className="text-soft">
                <span className="text-muted">Can fill: </span>
                <span className="font-medium text-control">{describeHomeAssistantFill(fill.items)}</span>
              </p>
            )}
            {fill.newArea && (
              <p className="text-muted">
                {HOME_ASSISTANT_FILL_LABELS.area}: {fill.newArea} isn’t an area in PairBasket yet.{' '}
                <TextButton disabled={addingArea} onClick={() => void addArea(fill.newArea!)}>
                  {addingArea ? 'Adding…' : `Add ${fill.newArea}`}
                </TextButton>
              </p>
            )}
          </div>
          {fill.items.length > 0 && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                onFill(fill.changes);
                setFilled(`Filled ${plural(fill.items.length, 'field')}: saved when you press Save.`);
                setOpen(false);
              }}>
              Fill {plural(fill.items.length, 'blank')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  // Not cached yet: offer on-demand fetch inside the Linked to card.
  if (!open) {
    return (
      <div className="border-t border-line pt-2">
        <TextButton
          onClick={() => {
            setFilled(null);
            setError(null);
            setOpen(true);
          }}>
          <Download aria-hidden="true" className="size-3.5" />
          Fill empty fields from HA
        </TextButton>
        {filled && (
          <span role="status" className="text-muted">
            {' '}
            {filled}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2 border-t border-line pt-2">
      {error && <Notice>{error}</Notice>}
      {query.isPending ? (
        <p className="text-muted">Reading Home Assistant’s devices…</p>
      ) : query.error ? (
        <Notice>{query.error.message || 'Home Assistant’s devices couldn’t be read.'}</Notice>
      ) : null}
      <div>
        <Button size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
