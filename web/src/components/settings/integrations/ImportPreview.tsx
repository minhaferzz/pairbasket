import { plural } from '@pairbasket/shared';
import { useState, type ReactNode } from 'react';
import { Button, TextButton } from '../../Button.js';
import { panelClass } from '../../Card.js';
import { Chip, type ChipTone } from '../../Chip.js';
import { DisclosureHeading } from '../../DisclosureHeading.js';
import { Notice } from '../../Notice.js';
import { cx } from '../../../lib/cx.js';

/** One entry of a file, as the preview shows it. */
export interface ImportRow<O extends string> {
  /** Its place in the file. */
  index: number;
  outcome: O;
  name: string | null;
  /** A word on it beyond its section: "Comes back from Trash". */
  tag?: { label: string; tone: ChipTone } | null;
  /** Lines under the name, joined with dots: its area, its maker and model, why it can't go in. */
  details: (string | null | undefined)[];
  /** Whether importing it would change something, so it can be ticked. */
  pickable: boolean;
}

interface ImportPreviewProps<O extends string> {
  fileName: string;
  /** How much the file holds: "3 entries". */
  count: string;
  /** Whether this preview came from an uploaded file or a live list. */
  source?: 'file' | 'list';
  /** The answer for this file isn't in yet. */
  pending: boolean;
  /** The answer on show is for a choice just changed, still being checked: nothing can be imported. */
  stale?: boolean;
  error: Error | null;
  rows: ImportRow<O>[] | null;
  /** The list's sections, top to bottom; each keeps the file's order. Empty ones aren't shown. */
  sections: { title: string; outcomes: O[] }[];
  /** Said when the file holds nothing. */
  empty: string;
  /** Said when nothing in the file would change anything. */
  nothingToImport: string;
  /** Choices above the list, such as what to do with devices already saved. */
  options?: ReactNode;
  importing: boolean;
  /** Imports the ticked entries, by their place in the file. */
  onImport: (indexes: number[]) => void;
  onCancel: () => void;
}

function EntryRow<O extends string>({
  row,
  checked,
  onToggle,
}: {
  row: ImportRow<O>;
  checked: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const details = row.details.filter(Boolean);
  return (
    <li>
      <label className={cx('flex items-start gap-3 px-3 py-2.5', row.pickable ? 'cursor-pointer' : 'opacity-70')}>
        <input
          type="checkbox"
          checked={checked}
          disabled={!row.pickable}
          onChange={(e) => onToggle(e.target.checked)}
          className="accent-brand-600 mt-0.5"
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={cx('text-sm font-medium', !row.name && 'text-muted')}>{row.name ?? 'Unnamed device'}</span>
            {row.tag && <Chip tone={row.tag.tone}>{row.tag.label}</Chip>}
          </span>
          {details.length > 0 && <span className="block text-muted">{details.join(' · ')}</span>}
        </span>
      </label>
    </li>
  );
}

/**
 * One section of a preview's box: its title and count, which stay at the top of the box while
 * its rows (`<li>`s) scroll under it, and fold it away when pressed.
 */
export function PreviewSection({
  title,
  count,
  defaultOpen = true,
  action,
  children,
}: {
  title: string;
  count: number;
  /** Open to start with; a long list that's seldom needed can start closed. */
  defaultOpen?: boolean;
  /** A button at the right of the title, such as Show hidden. */
  action?: ReactNode;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section aria-label={title} className="border-b border-line last:border-b-0">
      <div className="sticky top-0 z-10 flex items-center gap-2 px-3 py-2 bg-subtle border-b border-line">
        <DisclosureHeading level="h5" open={open} onToggle={() => setOpen((o) => !o)} count={count}>
          {title}
        </DisclosureHeading>
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {open && children && <ul className="divide-y divide-line">{children}</ul>}
    </section>
  );
}

/**
 * A file about to be imported, entry by entry: what would happen to each, in sections, with the
 * ones that would change something ticked. Import and Cancel stay under the list. Give it a
 * `key` per file chosen, so ticks don't carry over to another file.
 */
export function ImportPreview<O extends string>({
  fileName,
  count,
  source = 'file',
  pending,
  stale = false,
  error,
  rows,
  sections,
  empty,
  nothingToImport,
  options,
  importing,
  onImport,
  onCancel,
}: ImportPreviewProps<O>) {
  // Entries unticked by hand; everything that can be imported starts ticked.
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set());
  const pickable = rows?.filter((r) => r.pickable) ?? [];
  const picked = pickable.filter((r) => !unticked.has(r.index)).map((r) => r.index);

  const toggle = (index: number, checked: boolean) =>
    setUnticked((prev) => {
      const next = new Set(prev);
      if (checked) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm">
          <span className="font-medium">{fileName}</span>
          <span className="text-muted"> · {count}</span>
        </div>
        {pickable.length > 1 && (
          <span className="flex gap-3">
            <TextButton onClick={() => setUnticked(new Set())}>Select all</TextButton>
            <TextButton onClick={() => setUnticked(new Set(rows!.map((r) => r.index)))}>Select none</TextButton>
          </span>
        )}
      </div>

      {options}

      {pending && <p className="text-muted">{source === 'list' ? 'Checking the list…' : 'Checking the file…'}</p>}
      {error && (
        <Notice>
          {error.message || (source === 'list' ? 'That list couldn’t be checked.' : 'That file couldn’t be checked.')}
        </Notice>
      )}
      {rows &&
        (rows.length === 0 ? (
          <p className="text-muted">{empty}</p>
        ) : (
          <div className={cx(panelClass, 'max-h-96 overflow-y-auto', stale && 'opacity-60')}>
            {sections.map(({ title, outcomes }) => {
              const shown = rows.filter((r) => outcomes.includes(r.outcome));
              if (!shown.length) return null;
              return (
                <PreviewSection key={title} title={title} count={shown.length}>
                  {shown.map((row) => (
                    <EntryRow
                      key={row.index}
                      row={row}
                      checked={row.pickable && !unticked.has(row.index)}
                      onToggle={(checked) => toggle(row.index, checked)}
                    />
                  ))}
                </PreviewSection>
              );
            })}
          </div>
        ))}
      {rows && rows.length > 0 && pickable.length === 0 && <p className="text-muted">{nothingToImport}</p>}

      <div className="flex gap-2">
        <Button
          disabled={!rows || stale || picked.length === 0 || importing}
          onClick={() => onImport(picked)}
          variant="primary">
          {importing ? 'Importing…' : picked.length ? `Import ${plural(picked.length, 'device')}` : 'Import'}
        </Button>
        {/* Cancel can't stop an import under way: it waits, like Import. */}
        <Button onClick={onCancel} disabled={importing} variant="secondary">
          {rows && pickable.length === 0 ? 'Done' : 'Cancel'}
        </Button>
      </div>
    </div>
  );
}
