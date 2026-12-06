import { NO_CRITERIA, type Criteria, type FilterChoices, type FilterOption } from '@pairbasket/shared';
import { useState } from 'react';
import { Modal, ModalHeader } from './Modal.js';
import { Button, TextButton } from './Button.js';

type Multi = 'areaIds' | 'categoryIds' | 'tagNames' | 'protocols' | 'sources';

interface FilterSheetProps {
  criteria: Criteria;
  choices: FilterChoices;
  /** How many devices a set of criteria would show, with the list's own rules. */
  countFor: (c: Criteria) => number;
  onApply: (c: Criteria) => void;
  onClose: () => void;
}

/**
 * Every filter in one sheet, for phone-width screens where the row of menus doesn't fit (the
 * mobile app's Filters sheet). Options that match no device stay behind "Show all" unless
 * picked. Changes are a draft until "Show N devices", which previews the count; closing drops
 * the draft. Render it only while open, so each opening starts from what's applied.
 */
export function FilterSheet({ criteria, choices, countFor, onApply, onClose }: FilterSheetProps) {
  const [draft, setDraft] = useState(criteria);
  const [expanded, setExpanded] = useState<Multi[]>([]);
  const toggle = (key: Multi, value: string) =>
    setDraft((d) => {
      const list = d[key] as string[];
      const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
      return { ...d, [key]: next };
    });

  const count = countFor(draft);

  const group = (title: string, key: Multi, options: FilterOption[]) => {
    const picked = draft[key] as string[];
    const open = expanded.includes(key);
    const shown = open ? options : options.filter((o) => o.count > 0 || picked.includes(o.value));
    const hidden = options.length - shown.length;
    return (
      <fieldset className="space-y-2">
        <legend className="text-[11px] font-semibold uppercase tracking-wide text-muted mb-2">{title}</legend>
        <div className="flex flex-wrap gap-1.5">
          <Pill label="All" selected={picked.length === 0} onClick={() => setDraft((d) => ({ ...d, [key]: [] }))} />
          {shown.map((o) => (
            <Pill
              key={o.value}
              label={o.label}
              count={o.count}
              selected={picked.includes(o.value)}
              onClick={() => toggle(key, o.value)}
            />
          ))}
          {hidden > 0 && (
            <TextButton
              onClick={() => setExpanded((e) => [...e, key])}
              aria-label={`Show all ${options.length} ${title.toLowerCase()}, including ${hidden} with no devices`}
              className="px-2 py-1.5 text-xs">
              Show all {options.length}
            </TextButton>
          )}
        </div>
      </fieldset>
    );
  };

  return (
    <Modal onClose={onClose} labelledBy="filter-sheet-title" align="sheet" className="sm:max-w-lg flex flex-col">
      <ModalHeader id="filter-sheet-title" title="Filters" onClose={onClose} className="px-5 pt-4 pb-3" />

      <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-4 space-y-5">
        {(choices.incomplete > 0 || choices.retired > 0) && (
          <fieldset>
            <legend className="text-[11px] font-semibold uppercase tracking-wide text-muted mb-2">Show</legend>
            <div className="flex flex-wrap gap-1.5">
              {choices.incomplete > 0 && (
                <Pill
                  label="Incomplete only"
                  count={choices.incomplete}
                  tone="warning"
                  selected={draft.incompleteOnly}
                  onClick={() => setDraft((d) => ({ ...d, incompleteOnly: !d.incompleteOnly }))}
                />
              )}
              {choices.retired > 0 && (
                <Pill
                  label="Retired"
                  count={choices.retired}
                  selected={draft.showRetired}
                  onClick={() => setDraft((d) => ({ ...d, showRetired: !d.showRetired }))}
                />
              )}
            </div>
          </fieldset>
        )}
        {group('Areas', 'areaIds', choices.areas)}
        {choices.categories.length > 0 && group('Categories', 'categoryIds', choices.categories)}
        {choices.tags.length > 0 && group('Tags', 'tagNames', choices.tags)}
        {(choices.protocols.length > 1 || draft.protocols.length > 0) &&
          group('Protocols', 'protocols', choices.protocols)}
        {(choices.sources.length > 0 || draft.sources.length > 0) && group('Linked', 'sources', choices.sources)}
      </div>

      <div className="flex gap-2 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-line">
        <Button
          // The search box isn't in the sheet, so Reset leaves it alone.
          onClick={() => setDraft((d) => ({ ...NO_CRITERIA, search: d.search }))}
          variant="secondary"
          size="lg">
          Reset
        </Button>
        <Button
          onClick={() => {
            onApply(draft);
            onClose();
          }}
          variant="primary"
          size="lg"
          className="flex-1">
          {count === 0 ? 'No devices match' : `Show ${count} ${count === 1 ? 'device' : 'devices'}`}
        </Button>
      </div>
    </Modal>
  );
}

function Pill({
  label,
  count,
  selected,
  onClick,
  tone,
}: {
  label: string;
  count?: number;
  selected: boolean;
  onClick: () => void;
  tone?: 'warning';
}) {
  const on =
    tone === 'warning'
      ? 'bg-amber-500/15 border-amber-500 text-amber-600 dark:text-amber-400 font-semibold'
      : 'bg-brand-500/15 border-brand-500 text-brand-600 dark:text-brand-400 font-semibold';
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border cursor-pointer ${
        selected ? on : 'bg-surface border-line text-control'
      }`}>
      <span>{label}</span>
      {/* The space isn't drawn (the gap spaces them), but keeps the name "Office 1", not "Office1". */}
      {count !== undefined && ' '}
      {count !== undefined && <span className={`tabular-nums ${selected ? '' : 'text-slate-400'}`}>{count}</span>}
    </button>
  );
}
