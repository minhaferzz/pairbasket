import {
  NO_CRITERIA,
  type Criteria,
  type FilterChoices,
  type FilterOption,
} from '@pairbasket/shared';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type Multi = 'areaIds' | 'categoryIds' | 'tagNames' | 'protocols';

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
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Focus moves into the sheet, and back to whatever opened it when it closes. Runs once per
  // opening, however often the parent re-renders.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      opener?.focus();
    };
  }, []);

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
        <legend className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
          {title}
        </legend>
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
            <button
              type="button"
              onClick={() => setExpanded((e) => [...e, key])}
              aria-label={`Show all ${options.length} ${title.toLowerCase()}, including ${hidden} with no devices`}
              className="px-2 py-1.5 text-xs font-medium text-brand-600 dark:text-brand-400 cursor-pointer"
            >
              Show all {options.length}
            </button>
          )}
        </div>
      </fieldset>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="filter-sheet-title"
        tabIndex={-1}
        className="w-full sm:max-w-lg max-h-[85dvh] flex flex-col bg-white dark:bg-night-850 border border-slate-200 dark:border-night-700 rounded-t-2xl sm:rounded-2xl shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
          <h3 id="filter-sheet-title" className="text-base font-semibold">
            Filters
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg bg-slate-100 dark:bg-night-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-4 space-y-5">
          {(choices.incomplete > 0 || choices.retired > 0) && (
            <fieldset>
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
                Show
              </legend>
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
        </div>

        <div className="flex gap-2 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-200 dark:border-night-700">
          <button
            type="button"
            // The search box isn't in the sheet, so Reset leaves it alone.
            onClick={() => setDraft((d) => ({ ...NO_CRITERIA, search: d.search }))}
            className="px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-200 dark:border-night-700 text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
            className="flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold bg-brand-600 hover:bg-brand-700 text-white cursor-pointer"
          >
            {count === 0 ? 'No devices match' : `Show ${count} ${count === 1 ? 'device' : 'devices'}`}
          </button>
        </div>
      </div>
    </div>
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
        selected
          ? on
          : 'bg-white dark:bg-night-850 border-slate-200 dark:border-night-700 text-slate-700 dark:text-slate-300'
      }`}
    >
      <span>{label}</span>
      {count !== undefined && (
        <span className={`tabular-nums ${selected ? '' : 'text-slate-400'}`}>{count}</span>
      )}
    </button>
  );
}
