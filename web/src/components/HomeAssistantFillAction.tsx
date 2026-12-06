import {
  HOME_ASSISTANT_FILL_LABELS,
  homeAssistantFill,
  plural,
  type FillableDevice,
  type HomeAssistantFill,
} from '@pairbasket/shared';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { useAreaList, useHomeAssistantDevices } from '../lib/queries.js';
import { Button, TextButton } from './Button.js';
import { Panel } from './Card.js';
import { Notice } from './Notice.js';

/**
 * In a device's Edit dialog, for a device linked to Home Assistant while connected: **Fill blanks
 * from Home Assistant** shows what its Home Assistant device would put in the empty manufacturer,
 * model, serial number and area, and **Fill** puts it in the form. Nothing is saved until Save.
 * An area PairBasket doesn't have is only offered: **Add area** makes it.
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
  const areas = useAreaList();
  const query = useHomeAssistantDevices({ enabled: open });

  if (!open) {
    return (
      <p className="text-muted">
        <TextButton
          onClick={() => {
            setFilled(null);
            setError(null);
            setOpen(true);
          }}>
          <Download aria-hidden="true" className="size-3.5" />
          Fill blanks from Home Assistant
        </TextButton>
        {filled && <span role="status"> {filled}</span>}
      </p>
    );
  }

  const close = () => setOpen(false);
  const ha = query.data?.devices.find((d) => d.id === haDeviceId);
  const fill = ha ? homeAssistantFill(draft, ha, areas) : null;

  const addArea = async (name: string) => {
    setError(null);
    setAddingArea(true);
    try {
      onFill({ areaId: await onCreateArea(name) });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'The area couldn’t be added.');
    } finally {
      setAddingArea(false);
    }
  };

  return (
    <Panel className="p-3 space-y-2">
      <p className="font-semibold">Fill blanks from Home Assistant</p>
      {error && <Notice>{error}</Notice>}
      {query.isPending ? (
        <p className="text-muted">Reading Home Assistant’s devices…</p>
      ) : query.error ? (
        <Notice>{query.error.message || 'Home Assistant’s devices couldn’t be read.'}</Notice>
      ) : !fill ? (
        <p className="text-muted">Its Home Assistant device isn’t there anymore, so there’s nothing to fill.</p>
      ) : fill.items.length === 0 && !fill.newArea ? (
        <p className="text-muted">Nothing to fill: Home Assistant has nothing for the empty fields.</p>
      ) : (
        <>
          <p className="text-muted">Only empty fields are filled. Nothing is saved until you press Save.</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            {fill.items.map((item) => (
              <div key={item.field} className="contents">
                <dt className="text-muted">{HOME_ASSISTANT_FILL_LABELS[item.field]}</dt>
                <dd className="wrap-break-word">{item.value}</dd>
              </div>
            ))}
            {fill.newArea && (
              <div className="contents">
                <dt className="text-muted">{HOME_ASSISTANT_FILL_LABELS.area}</dt>
                <dd>
                  {fill.newArea} isn’t an area in PairBasket yet.{' '}
                  <TextButton disabled={addingArea} onClick={() => void addArea(fill.newArea!)}>
                    {addingArea ? 'Adding…' : 'Add it'}
                  </TextButton>
                </dd>
              </div>
            )}
          </dl>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {fill && fill.items.length > 0 && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              onFill(fill.changes);
              setFilled(`Filled ${plural(fill.items.length, 'field')}: saved when you press Save.`);
              close();
            }}>
            Fill {plural(fill.items.length, 'field')}
          </Button>
        )}
        <Button size="sm" onClick={close}>
          {fill && fill.items.length > 0 ? 'Cancel' : 'Close'}
        </Button>
      </div>
    </Panel>
  );
}
