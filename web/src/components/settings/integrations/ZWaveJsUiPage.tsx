import {
  plural,
  ZWaveJsUiImportRequestSchema,
  type ZWaveJsUiEntry,
  type ZWaveJsUiImportEntry,
  type ZWaveJsUiOutcome,
} from '@pairbasket/shared';
import { useRef, useState } from 'react';
import { Button, TextButton } from '../../Button.js';
import { panelClass } from '../../Card.js';
import { Chip, type ChipTone } from '../../Chip.js';
import { FileDropZone } from '../../FileDropZone.js';
import { Notice } from '../../Notice.js';
import { cx } from '../../../lib/cx.js';
import { useImportZWaveJsUi } from '../../../lib/mutations.js';
import { useZWaveJsUiPreview } from '../../../lib/queries.js';
import { SettingsGroup } from '../SettingsGroup.js';
import type { Banner } from '../useBanner.js';

/** Entries that would change something, and so can be picked. */
const PICKABLE: ReadonlySet<ZWaveJsUiOutcome> = new Set(['new', 'inTrash']);

/** What a row says about an entry, beyond the section it's in. */
const OUTCOME_LABELS: Partial<Record<ZWaveJsUiOutcome, { label: string; tone: ChipTone }>> = {
  inTrash: { label: 'Comes back from Trash', tone: 'brand' },
  invalid: { label: 'DSK can’t be read', tone: 'amber' },
  repeat: { label: 'Listed twice in the file', tone: 'outline' },
};

/** The list's sections, top to bottom; each keeps the file's order. Empty ones aren't shown. */
const SECTIONS: { title: string; outcomes: ZWaveJsUiOutcome[] }[] = [
  { title: 'New', outcomes: ['new', 'inTrash'] },
  { title: 'Can’t be imported', outcomes: ['invalid', 'repeat'] },
  { title: 'Already saved', outcomes: ['saved'] },
];

function EntryRow({
  entry,
  checked,
  onToggle,
}: {
  entry: ZWaveJsUiImportEntry;
  checked: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const pickable = PICKABLE.has(entry.outcome);
  const tag = OUTCOME_LABELS[entry.outcome];
  const details = [
    entry.location,
    [entry.manufacturer, entry.model].filter(Boolean).join(' '),
    entry.pin ? `PIN ${entry.pin}` : null,
  ].filter(Boolean);
  return (
    <li>
      <label className={cx('flex items-start gap-3 px-3 py-2.5', pickable ? 'cursor-pointer' : 'opacity-70')}>
        <input
          type="checkbox"
          checked={checked}
          disabled={!pickable}
          onChange={(e) => onToggle(e.target.checked)}
          className="accent-brand-600 mt-0.5"
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={cx('text-sm font-medium', !entry.name && 'text-muted')}>
              {entry.name ?? 'Unnamed device'}
            </span>
            {tag && <Chip tone={tag.tone}>{tag.label}</Chip>}
          </span>
          {details.length > 0 && <span className="block text-muted">{details.join(' · ')}</span>}
        </span>
      </label>
    </li>
  );
}

/**
 * Settings › Integrations › Z-Wave JS UI: its SmartStart list comes in as its exported file.
 * Pick the entries, and each DSK becomes a device.
 */
export function ZWaveJsUiPage({ banner }: { banner: Banner }) {
  const { runAction, setMessage } = banner;
  const importEntries = useImportZWaveJsUi();
  // Each chosen file has its own number, so its preview is never another file's.
  const filesChosen = useRef(0);
  const [file, setFile] = useState<{ id: number; name: string; entries: ZWaveJsUiEntry[] } | null>(null);
  // Entries unticked by hand; everything that can be imported starts ticked.
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set());
  const previewQuery = useZWaveJsUiPreview(file);
  const preview = previewQuery.data ?? null;

  const picked = preview
    ? preview.entries.filter((e) => PICKABLE.has(e.outcome) && !unticked.has(e.index)).map((e) => e.index)
    : [];
  const pickable = preview ? preview.entries.filter((e) => PICKABLE.has(e.outcome)).length : 0;

  const chooseFile = (chosen: File) =>
    runAction('That isn’t a Z-Wave JS UI SmartStart export', async () => {
      let entries: ZWaveJsUiEntry[];
      try {
        entries = ZWaveJsUiImportRequestSchema.parse(JSON.parse(await chosen.text()));
      } catch {
        throw new Error(
          `${chosen.name} isn’t a Z-Wave JS UI SmartStart export. In Z-Wave JS UI, open SmartStart and use Export to save the list.`
        );
      }
      filesChosen.current += 1;
      setUnticked(new Set());
      setFile({ id: filesChosen.current, name: chosen.name, entries });
    });

  const cancel = () => setFile(null);

  const toggle = (index: number, checked: boolean) =>
    setUnticked((prev) => {
      const next = new Set(prev);
      if (checked) next.delete(index);
      else next.add(index);
      return next;
    });

  const tickAll = (checked: boolean) =>
    setUnticked(checked || !preview ? new Set() : new Set(preview.entries.map((e) => e.index)));

  const runImport = () =>
    runAction('The import failed', async () => {
      if (!file) return;
      const res = await importEntries.mutateAsync(picked.map((i) => file.entries[i]!));
      const done = [
        res.added ? `${plural(res.added, 'device')} added` : null,
        res.restored ? `${res.restored} back from Trash` : null,
        res.areasCreated ? `${plural(res.areasCreated, 'new area')}` : null,
      ].filter(Boolean);
      setMessage(`Imported from Z-Wave JS UI${done.length ? `: ${done.join(', ')}` : ''}.`);
      cancel();
    });

  return (
    <div className="space-y-4">
      <SettingsGroup title="Import your SmartStart list">
        {!file ? (
          <>
            <p className="text-soft leading-relaxed">
              In Z-Wave JS UI, open <span className="font-medium">SmartStart</span> and use{' '}
              <span className="font-medium">Export</span> to save the list, then drop that file here. Each DSK comes in
              with its name, and its location becomes an area. You’ll pick which entries to import first.
            </p>
            <p className="text-muted">
              Codes you’ve already saved, scanned or typed, are left as they are. Devices added with only an S2 PIN
              aren’t on the SmartStart list.
            </p>
            <FileDropZone
              accept="application/json,.json"
              title="Drop provisioningEntries.json here, or click to choose it"
              hint="Nothing is saved until you’ve picked the entries."
              inputLabel="Choose a Z-Wave JS UI SmartStart export"
              onFile={(f) => void chooseFile(f)}
            />
          </>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-sm">
                <span className="font-medium">{file.name}</span>
                <span className="text-muted"> · {plural(file.entries.length, 'entry', 'entries')}</span>
              </div>
              {pickable > 1 && (
                <span className="flex gap-3">
                  <TextButton onClick={() => tickAll(true)}>Select all</TextButton>
                  <TextButton onClick={() => tickAll(false)}>Select none</TextButton>
                </span>
              )}
            </div>

            {previewQuery.isPending && <p className="text-muted">Checking the file…</p>}
            {previewQuery.error && <Notice>{previewQuery.error.message || 'That file couldn’t be checked.'}</Notice>}
            {preview &&
              (preview.entries.length === 0 ? (
                <p className="text-muted">The file has no SmartStart entries.</p>
              ) : (
                <div className={cx(panelClass, 'max-h-96 overflow-y-auto')}>
                  {SECTIONS.map(({ title, outcomes }) => {
                    const rows = preview.entries.filter((e) => outcomes.includes(e.outcome));
                    if (!rows.length) return null;
                    return (
                      <section key={title} aria-label={title} className="border-b border-line last:border-b-0">
                        {/* Stays at the top of the box while its rows scroll under it. */}
                        <h5 className="sticky top-0 flex items-center gap-2 px-3 py-1.5 bg-field border-b border-line font-semibold text-soft">
                          <span>{title}</span>
                          <span className="font-normal text-muted tabular-nums">{rows.length}</span>
                        </h5>
                        <ul className="divide-y divide-line">
                          {rows.map((entry) => (
                            <EntryRow
                              key={entry.index}
                              entry={entry}
                              checked={PICKABLE.has(entry.outcome) && !unticked.has(entry.index)}
                              onToggle={(checked) => toggle(entry.index, checked)}
                            />
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              ))}
            {preview && pickable === 0 && preview.entries.length > 0 && (
              <p className="text-muted">Everything in this file is already saved.</p>
            )}

            <div className="flex gap-2">
              <Button
                disabled={!preview || picked.length === 0 || importEntries.isPending}
                onClick={() => void runImport()}
                variant="primary">
                {importEntries.isPending
                  ? 'Importing…'
                  : picked.length
                    ? `Import ${plural(picked.length, 'device')}`
                    : 'Import'}
              </Button>
              <Button onClick={cancel} variant="secondary">
                Cancel
              </Button>
            </div>
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}
