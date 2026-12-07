import {
  plural,
  ZWaveJsUiImportRequestSchema,
  type ZWaveJsUiEntry,
  type ZWaveJsUiImportEntry,
  type ZWaveJsUiOutcome,
} from '@pairbasket/shared';
import { useRef, useState } from 'react';
import { TextButton } from '../../Button.js';
import { type ChipTone } from '../../Chip.js';
import { FileDropZone } from '../../FileDropZone.js';
import { useImportZWaveJsUi } from '../../../lib/mutations.js';
import { useZWaveJsUiPreview } from '../../../lib/queries.js';
import { SettingsGroup } from '../SettingsGroup.js';
import type { Banner } from '../useBanner.js';
import { ImportPreview, type ImportRow } from './ImportPreview.js';

/** Entries that would change something, and so can be picked. */
const PICKABLE: ReadonlySet<ZWaveJsUiOutcome> = new Set(['new', 'inTrash']);

/** What a row says about an entry, beyond the section it's in. */
const OUTCOME_LABELS: Partial<Record<ZWaveJsUiOutcome, { label: string; tone: ChipTone }>> = {
  inTrash: { label: 'Comes back from Trash', tone: 'brand' },
  trashBlocked: { label: 'In Trash, and another device has one of its codes', tone: 'amber' },
  invalid: { label: 'DSK can’t be read', tone: 'amber' },
  repeat: { label: 'Listed twice in the file', tone: 'outline' },
};

/** The list's sections, top to bottom; each keeps the file's order. Empty ones aren't shown. */
const SECTIONS: { title: string; outcomes: ZWaveJsUiOutcome[] }[] = [
  { title: 'New', outcomes: ['new', 'inTrash'] },
  { title: 'Can’t be imported', outcomes: ['trashBlocked', 'invalid', 'repeat'] },
  { title: 'Already saved', outcomes: ['saved'] },
];

/** An entry as the preview shows it. */
const toRow = (entry: ZWaveJsUiImportEntry): ImportRow<ZWaveJsUiOutcome> => ({
  index: entry.index,
  outcome: entry.outcome,
  name: entry.name,
  tag: OUTCOME_LABELS[entry.outcome],
  details: [
    entry.location,
    [entry.manufacturer, entry.model].filter(Boolean).join(' '),
    entry.pin ? `PIN ${entry.pin}` : null,
  ],
  pickable: PICKABLE.has(entry.outcome),
});

/**
 * Settings › Integrations › Z-Wave JS UI (standalone): its SmartStart list comes in as its exported file.
 * For Z-Wave JS UI run without Home Assistant; with Home Assistant, its SmartStart list comes
 * through the Home Assistant integration instead, whichever Z-Wave server is underneath.
 * Pick the entries, and each DSK becomes a device.
 */
export function ZWaveJsUiPage({
  banner,
  onOpenHomeAssistant,
}: {
  banner: Banner;
  /** Opens the Home Assistant integration, for those who run Z-Wave through it. */
  onOpenHomeAssistant: () => void;
}) {
  const { runAction, setMessage } = banner;
  const importEntries = useImportZWaveJsUi();
  // Each chosen file has its own number, so its preview is never another file's.
  const filesChosen = useRef(0);
  const [file, setFile] = useState<{ id: number; name: string; entries: ZWaveJsUiEntry[] } | null>(null);
  const previewQuery = useZWaveJsUiPreview(file);
  const preview = previewQuery.data ?? null;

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
      setFile({ id: filesChosen.current, name: chosen.name, entries });
    });

  const cancel = () => setFile(null);

  const runImport = (picked: number[]) =>
    runAction('The import failed', async () => {
      if (!file) return;
      const res = await importEntries.mutateAsync(picked.map((i) => file.entries[i]!));
      const done = [
        res.added ? `${plural(res.added, 'device')} added` : null,
        res.restored ? `${res.restored} back from Trash` : null,
        res.areasCreated ? `${plural(res.areasCreated, 'new area')}` : null,
      ].filter(Boolean);
      setMessage(`Imported from Z-Wave JS UI${done.length ? `: ${done.join(', ')}` : ''}.`);
      // Only this file's preview closes: not one chosen since.
      setFile((current) => (current?.id === file.id ? null : current));
    });

  return (
    <div className="space-y-4">
      <p className="text-muted leading-relaxed">
        Using Home Assistant? Its SmartStart codes come through the{' '}
        <TextButton onClick={onOpenHomeAssistant}>Home Assistant integration</TextButton>, even when Z-Wave JS UI is its
        Z-Wave server. This page is for Z-Wave JS UI on its own, or for SmartStart entries whose devices haven’t joined
        the network yet.
      </p>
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
          <ImportPreview
            key={file.id}
            fileName={file.name}
            count={plural(file.entries.length, 'entry', 'entries')}
            pending={previewQuery.isPending}
            error={previewQuery.error}
            rows={preview?.entries.map(toRow) ?? null}
            sections={SECTIONS}
            empty="The file has no SmartStart entries."
            nothingToImport="Everything in this file is already saved."
            importing={importEntries.isPending}
            onImport={(picked) => void runImport(picked)}
            onCancel={cancel}
          />
        )}
      </SettingsGroup>
    </div>
  );
}
