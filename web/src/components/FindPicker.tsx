import { matchesWords } from '@pairbasket/shared';
import { Check, ChevronDown, Star } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../lib/cx.js';
import { Button, TextButton } from './Button.js';
import { CheckboxLabel } from './Checkbox.js';
import { eyebrowClass, panelClass } from './Card.js';
import { Chip } from './Chip.js';
import { inputClass, TextInput } from './Field.js';
import { Modal, ModalHeader } from './Modal.js';
import { Notice } from './Notice.js';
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
  /** False for one that can't have a pairing code (a Chromecast); hidden unless "Any protocol" is ticked. */
  canHaveCodes: boolean;
  /** Why it can't be picked, such as "Linked to Plug": shown greyed, or hidden while "Hide linked" is on. */
  taken?: string | null;
  /** Set aside (Ignore on the matching screen): never under Best matches, last in the list, and marked. */
  ignored?: boolean;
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
  /** Offer "Any protocol", for devices that can't have codes too: for Home Assistant's devices, not for devices here, which all have codes. */
  kindFilter?: boolean;
  /** What "linked" means in the filter: "Hide linked". */
  hideTakenLabel?: string;
  onPick: (id: string) => void;
  /** Takes back the one chosen: offered as Clear match while there is one. */
  onClear?: () => void;
  /** Shown while the list is still loading from the server. */
  loading?: boolean;
  /** Error message if loading failed. */
  error?: string | null;
  /** Optional secondary action shown in the footer (e.g., "Paste device URL or ID instead"). */
  footerAction?: ReactNode;
  onClose: () => void;
}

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
  loading = false,
  error = null,
  footerAction,
  onClose,
}: FindPickerProps) {
  const id = useId();
  const areas = useMemo(
    () =>
      [...new Set(items.map((i) => i.area).filter((a): a is string => Boolean(a)))].sort((a, b) => a.localeCompare(b)),
    [items]
  );
  const [query, setQuery] = useState('');
  const [withoutCodes, setWithoutCodes] = useState(false);
  const [areaTouched, setAreaTouched] = useState(false);
  const defaultMatch = defaultArea ? (areas.find((a) => a.toLowerCase() === defaultArea.toLowerCase()) ?? '') : '';
  const [area, setArea] = useState(defaultMatch);
  if (!areaTouched && !area && defaultMatch) setArea(defaultMatch);
  const [hideTaken, setHideTaken] = useState(true);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const shown = items.filter(
    (item) =>
      (!kindFilter || withoutCodes || item.canHaveCodes || item.id === value) &&
      (!area || item.area === area) &&
      (!hideTaken || !item.taken || item.id === value) &&
      matchesWords(query, item.name, ...item.search)
  );
  const isBest = (i: PickerItem) => i.score > 0 && !i.ignored;
  const best = shown.filter(isBest).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const rest = shown
    .filter((i) => !isBest(i))
    .sort((a, b) => Number(Boolean(a.ignored)) - Number(Boolean(b.ignored)) || a.name.localeCompare(b.name));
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
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => Math.min(Math.max(a + step, 0), pickable.length - 1));
    } else if (e.key === 'Enter' && activeItem) onPick(activeItem.id);
    else return;
    e.preventDefault();
  };

  // Each group is a card of its own under a heading with how many it holds: Best matches with a
  // star and a faint green border. The row the arrow keys are on has a green tint; the one already
  // chosen, a ✓.
  const group = (label: string, list: PickerItem[], best = false) =>
    list.length > 0 && (
      <div role="group" aria-label={label}>
        <div
          className={cx(
            'flex items-center gap-2 px-1 pb-2',
            eyebrowClass,
            best ? 'text-brand-600 dark:text-brand-400' : 'text-soft'
          )}>
          {best && <Star aria-hidden="true" className="size-3.5" />}
          {label}
          <span
            className={cx(
              'rounded-full border px-1.5 py-px tabular-nums tracking-normal',
              best ? 'border-brand-500/40' : 'border-line-strong'
            )}>
            {list.length}
          </span>
        </div>
        <div className={cx(panelClass, 'overflow-hidden divide-y divide-line', best && 'border-brand-500/35')}>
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
                onMouseMove={() => {
                  if (!item.taken) setActive(pickable.indexOf(item));
                }}
                className={cx(
                  'flex w-full items-center gap-3 text-left px-3.5 py-2.5',
                  item.taken ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer',
                  isActive && 'bg-brand-500/10'
                )}>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-medium">{item.name || 'Unnamed device'}</span>
                    {item.reason && <Chip tone="brand-outline">{item.reason}</Chip>}
                    {item.taken && <Chip>{item.taken}</Chip>}
                    {item.ignored && <Chip>Ignored</Chip>}
                  </span>
                  {item.details && <span className="block text-muted">{item.details}</span>}
                </span>
                {item.id === value && (
                  <span
                    title="Chosen now"
                    className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-500/15 text-brand-600 dark:text-brand-400">
                    <Check aria-label="Chosen now" className="size-3.5" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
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
      {/* What to leave out on the left, the area on the right. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <CheckboxLabel checked={hideTaken} onChange={refilter(setHideTaken)}>
            {hideTakenLabel}
          </CheckboxLabel>
          {kindFilter && (
            <CheckboxLabel
              checked={withoutCodes}
              onChange={refilter(setWithoutCodes)}
              title="Also devices that can’t have pairing codes, such as Hue lights or Chromecasts">
              Any protocol
            </CheckboxLabel>
          )}
        </span>
        {areas.length > 0 && (
          // Labelled where it's seen: it can start on the device's own area.
          <label className="inline-flex items-center gap-1.5 text-soft">
            <span className="font-medium">Area</span>
            <Select
              size="sm"
              wrapperClassName="w-auto"
              value={area}
              onChange={(e) => {
                setAreaTouched(true);
                refilter(setArea)(e.target.value);
              }}>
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

      <div
        ref={listRef}
        id={`${id}-list`}
        role="listbox"
        aria-label={title}
        // Room on each side for the cards' borders and the highlight, inside the scrolling box.
        className="-mx-1 max-h-96 space-y-4 overflow-y-auto px-1 pt-1">
        {error ? (
          <Notice>{error}</Notice>
        ) : loading ? (
          <p className={cx(panelClass, 'px-3 py-4 text-muted')}>Reading Home Assistant’s devices…</p>
        ) : (
          <>
            {group('Best matches', best, true)}
            {group(best.length ? 'Everything else' : 'All devices', rest)}
            {ordered.length === 0 && (
              <p className={cx(panelClass, 'px-3 py-4 text-muted')}>
                Nothing matches.{' '}
                {area
                  ? 'Try Any area.'
                  : kindFilter && !withoutCodes
                    ? 'Tick Any protocol for devices without codes.'
                    : ''}
              </p>
            )}
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
        {!loading && !error && (
          <span className="text-muted">
            {shown.length} of {items.length}
            {hidden > 0 ? ' shown' : ''}
          </span>
        )}
        {value && onClear && (
          <TextButton tone="muted" className="underline" onClick={onClear}>
            Clear match
          </TextButton>
        )}
        {footerAction}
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
