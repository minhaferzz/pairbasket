import type { Device } from '@pairbasket/shared';
import { Merge, Pencil, Trash2 } from 'lucide-react';
import type { Selection } from '../hooks/useSelection.js';
import { isTouchDevice } from '../lib/secureScan.js';
import { Button, TextButton } from './Button.js';

/**
 * The bar at the bottom while selecting: how many are selected, Select all and Clear, and
 * Edit, Merge and Delete. The page fades out behind it so it reads as above the cards.
 */
export function SelectionBar({
  selection,
  visible,
  onEdit,
  onMerge,
  onDelete,
}: {
  selection: Selection;
  /** The devices on screen, for Select all. */
  visible: Device[];
  onEdit: () => void;
  onMerge: () => void;
  onDelete: () => void;
}) {
  const count = selection.selected.length;
  return (
    <>
      <div
        aria-hidden="true"
        className="no-print pointer-events-none fixed inset-x-0 bottom-0 h-32 z-20 bg-linear-to-t from-slate-50 via-slate-50/80 to-transparent dark:from-night-900 dark:via-night-900/80"
      />
      <div className="no-print fixed bottom-[max(1rem,env(safe-area-inset-bottom))] inset-x-4 max-w-2xl mx-auto z-30">
        {/* A raised panel (lighter than the cards, edged like a selected card). */}
        <div className="bg-raised border border-brand-500/60 dark:border-brand-400/50 rounded-2xl shadow-2xl shadow-slate-900/20 dark:shadow-black/60 ring-1 ring-black/5 dark:ring-black/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-3 min-h-7">
            <span className="text-sm font-semibold" aria-live="polite">
              {count > 0
                ? `${count} selected`
                : isTouchDevice()
                  ? 'Tap devices to select them'
                  : 'Click devices to select them · Shift-click for a range'}
            </span>
            {count < visible.length && (
              <TextButton onClick={() => selection.add(visible)}>Select all ({visible.length})</TextButton>
            )}
            {count > 0 && (
              <TextButton onClick={selection.clear} tone="muted">
                Clear
              </TextButton>
            )}
          </div>

          {/* Equal widths on a phone, so the bar never wraps unevenly. */}
          <div className="grid grid-cols-3 sm:flex items-center gap-2">
            <Button disabled={count === 0} onClick={onEdit} variant="primary">
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit</span>
            </Button>
            <Button
              disabled={count < 2}
              onClick={onMerge}
              title="Combine devices saved twice, such as one per sticker"
              variant="secondary">
              <Merge className="w-3.5 h-3.5" />
              <span>Merge</span>
            </Button>
            <Button disabled={count === 0} onClick={onDelete} variant="danger-soft">
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
