import { matchesWords } from '@pairbasket/shared';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../lib/cx.js';
import { Button, TextButton } from './Button.js';
import { Checkbox } from './Checkbox.js';
import { panelClass } from './Card.js';
import { Chip } from './Chip.js';
import { inputClass, TextInput } from './Field.js';
import { Modal, ModalHeader } from './Modal.js';
import { Segmented } from './Segmented.js';
import { Select } from './Select.js';

/** One thing to pick in a FindPicker: a Home Assistant device, or a device here. */
export interface PickerItem {
  id: string;
  name: string;
  /** Its line under the name: area, maker and model, integration. */
  details: string;
  /** What the search looks in, besides the name. */
  search: (string | null | undefined)[];
  area: string | null;
  /** How likely it is the one: above 0 puts it under Best matches, highest first. */
  score: number;
  /** A word on why it's likely, such as "Same serial number". */
  reason?: string | null;
  /** False for one that can't have a pairing code (a Chromecast); hidden while "Can have codes" is on. */
  canHaveCodes: boolean;
  /** Why it can't be picked, such as "Linked to Plug": shown greyed, or hidden while "Hide linked" is on. */
  taken?: string | null;
}

interface FindPickerProps {
  /** The dialog's title: "Choose its Home Assistant device". */
  title: string;
  /** What's being matched, shown at the top to compare against. */
  subject: { name: string; details: string };
  items: PickerItem[];
  /** The one chosen now, marked in the list. */
  value: string | null;
  /** The area to start filtered to, if any item is in it. */
  defaultArea?: string | null;
  /** Offer "Can have codes" and "All": for Home Assistant's devices, not for devices here, which all have codes. */
  kindFilter?: boolean;
  /** What "linked" means in the filter: "Hide linked". */
  hideTakenLabel?: string;
  onPick: (id: string) => void;
  /** Takes back the one chosen: offered as Clear match while there is one. */
  onClear?: () => void;
  onClose: () => void;
}

type Kind = 'codes' | 'all';
const KINDS = [
  { value: 'codes', label: 'Can have codes' },
  { value: 'all', label: 'All' },
] as const;

/**
 * A dialog to find one device in a long list: a search box (focused), filters for the kind of
 * device and its area, and the list, likeliest first under Best matches and the rest A–Z.
 * The arrow keys move through the list and Enter picks; Escape closes it.
 */
export function FindPicker({
  title,
  subject,
  items,
  value,
  defaultArea = null,
  kindFilter = false,
  hideTakenLabel = 'Hide linked',
  onPick,
  onClear,
  onClose,
}: FindPickerProps) {
  const id = useId();
  const areas = useMemo(
    () =>
      [...new Set(items.map((i) => i.area).filter((a): a is string => Boolean(a)))].sort((a, b) => a.localeCompare(b)),
    [items]
  );
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('codes');
  const [area, setArea] = useState(() =>
    defaultArea ? (areas.find((a) => a.toLowerCase() === defaultArea.toLowerCase()) ?? '') : ''
  );
  const [hideTaken, setHideTaken] = useState(true);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const shown = items.filter(
    (item) =>
      (!kindFilter || kind === 'all' || item.canHaveCodes || item.id === value) &&
      (!area || item.area === area) &&
      (!hideTaken || !item.taken || item.id === value) &&
      matchesWords(query, item.name, ...item.search)
  );
  const best = shown.filter((i) => i.score > 0).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const rest = shown.filter((i) => i.score <= 0).sort((a, b) => a.name.localeCompare(b.name));
  const ordered = [...best, ...rest];
  const pickable = ordered.filter((i) => !i.taken);
  const hidden = items.length - shown.length;

  // Back to the top of the list whenever what's shown changes.
  const refilter =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setActive(0);
    };
  const activeItem = pickable[Math.min(active, pickable.length - 1)];
  const optionId = (itemId: string) => `${id}-option-${itemId}`;
  useEffect(() => {
    if (!activeItem) return;
    document.getElementById(optionId(activeItem.id))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeItem?.id]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, pickable.length - 1));
    else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
    else if (e.key === 'Enter' && activeItem) onPick(activeItem.id);
    else return;
    e.preventDefault();
  };

  const group = (label: string, list: PickerItem[], hint = false) =>
    list.length > 0 && (
      <div role="group" aria-label={label}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-3 py-1.5 bg-subtle border-b border-line text-xs font-semibold text-soft">
          {label}
          {hint && (
            <span aria-hidden="true" className="hidden sm:inline font-normal text-muted">
              ↑↓ to navigate · Enter to choose
            </span>
          )}
        </div>
        {list.map((item) => {
          const isActive = item.id === activeItem?.id;
          return (
            <button
              key={item.id}
              id={optionId(item.id)}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={item.id === value}
              aria-disabled={Boolean(item.taken)}
              onClick={() => !item.taken && onPick(item.id)}
              onMouseMove={() => !item.taken && setActive(pickable.indexOf(item))}
              className={cx(
                'flex w-full items-center gap-3 text-left px-3 py-2 border-b border-line last:border-b-0',
                item.taken ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer',
                isActive && 'bg-brand-500/10'
              )}>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{item.name || 'Unnamed device'}</span>
                  {item.id === value && <Chip tone="brand">Chosen</Chip>}
                  {item.reason && <Chip tone="outline">{item.reason}</Chip>}
                  {item.taken && <Chip>{item.taken}</Chip>}
                </span>
                {item.details && <span className="block text-muted">{item.details}</span>}
              </span>
              {item.id === value && (
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-500/15 text-brand-600 dark:text-brand-400">
                  <Check aria-hidden="true" className="size-3.5" />
                </span>
              )}
            </button>
          );
        })}
      </div>
    );

  return (
    <Modal onClose={onClose} labelledBy={`${id}-title`} align="top" className="max-w-lg p-5 space-y-3 text-xs">
      <ModalHeader id={`${id}-title`} title={title} subtitle={`For ${subject.name}`} onClose={onClose}>
        {subject.details && <p className="text-xs text-muted">{subject.details}</p>}
      </ModalHeader>

      <TextInput
        data-autofocus
        type="search"
        role="combobox"
        aria-label="Search"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={activeItem ? optionId(activeItem.id) : undefined}
        placeholder="Search by name, area, maker or model"
        value={query}
        onChange={(e) => refilter(setQuery)(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {/* The kind on the left, the area on the right; Hide linked under them. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {kindFilter ? (
          <Segmented
            label="Which devices"
            kind="radio"
            options={KINDS}
            value={kind}
            onChange={refilter(setKind)}
            className="inline-grid grid-cols-2"
            optionClassName="px-2.5 py-1"
          />
        ) : (
          <span />
        )}
        {areas.length > 0 && (
          // Labelled where it's seen: it can start on the device's own area.
          <label className="inline-flex items-center gap-1.5 text-soft">
            <span className="font-medium">Area</span>
            <Select
              size="sm"
              wrapperClassName="w-auto"
              value={area}
              onChange={(e) => refilter(setArea)(e.target.value)}>
              <option value="">Any area</option>
              {areas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
      <label className="flex w-fit items-center gap-1.5 cursor-pointer text-soft">
        <Checkbox checked={hideTaken} onChange={(e) => refilter(setHideTaken)(e.target.checked)} />
        {hideTakenLabel}
      </label>

      <div
        ref={listRef}
        id={`${id}-list`}
        role="listbox"
        aria-label={title}
        className={cx(panelClass, 'max-h-96 overflow-y-auto')}>
        {group('Best matches', best, true)}
        {group(best.length ? 'Everything else' : 'All devices', rest, best.length === 0)}
        {ordered.length === 0 && (
          <p className="px-3 py-4 text-muted">
            Nothing matches. {area || (kindFilter && kind === 'codes') ? 'Try Any area, or All.' : ''}
          </p>
        )}
      </div>
      <div className="flex items-center gap-4">
        <span className="text-muted">
          {shown.length} of {items.length}
          {hidden > 0 ? ' shown' : ''}
        </span>
        {value && onClear && (
          <TextButton tone="muted" className="underline" onClick={onClear}>
            Clear match
          </TextButton>
        )}
        <Button className="ml-auto" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}

/**
 * The button that opens a FindPicker: it reads like a dropdown, showing what's chosen, or what
 * to do when nothing is.
 */
export function PickerButton({
  label,
  placeholder,
  onClick,
  ...aria
}: {
  label: ReactNode | null;
  placeholder: string;
  onClick: () => void;
  'aria-label'?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className={cx(inputClass({ size: 'sm' }), 'relative flex w-full items-center pr-7 text-left cursor-pointer')}
      {...aria}>
      <span className={cx('min-w-0 flex-1 truncate', !label && 'text-muted')}>{label ?? placeholder}</span>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-slate-400" />
    </button>
  );
}
