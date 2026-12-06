import {
  ExternalSourceSchema,
  plural,
  ScriptImportRequestSchema,
  type ScriptDevice,
  type ScriptImportEntry,
  type ScriptImportOutcome,
} from '@pairbasket/shared';
import { useRef, useState } from 'react';
import { type ChipTone } from '../../Chip.js';
import { Field, TextInput } from '../../Field.js';
import { FileDropZone } from '../../FileDropZone.js';
import { useImportDevices } from '../../../lib/mutations.js';
import { useDeviceListPreview } from '../../../lib/queries.js';
import { ExistingDevicesChoice, type ImportStrategy } from '../ExistingDevicesChoice.js';
import { SettingsGroup } from '../SettingsGroup.js';
import type { Banner } from '../useBanner.js';
import { ImportPreview, type ImportRow } from './ImportPreview.js';

/** Devices that importing would change, and so can be picked. */
const PICKABLE: ReadonlySet<ScriptImportOutcome> = new Set(['new', 'restored', 'updated']);

/** Devices the file has that are saved already, live or in Trash: what the strategy decides. */
const ALREADY_SAVED: ReadonlySet<ScriptImportOutcome> = new Set(['saved', 'updated', 'inTrash', 'restored']);

const OUTCOME_LABELS: Partial<Record<ScriptImportOutcome, { label: string; tone: ChipTone }>> = {
  restored: { label: 'Comes back from Trash', tone: 'brand' },
  inTrash: { label: 'In Trash', tone: 'outline' },
  repeat: { label: 'Listed twice in the file', tone: 'outline' },
};

const SECTIONS: { title: string; outcomes: ScriptImportOutcome[] }[] = [
  { title: 'New', outcomes: ['new'] },
  { title: 'Will be updated', outcomes: ['updated', 'restored'] },
  { title: 'Needs checking', outcomes: ['check'] },
  { title: 'Can’t be imported', outcomes: ['invalid', 'repeat'] },
  { title: 'Already saved', outcomes: ['saved', 'inTrash'] },
];

/** A device as the preview shows it: the answer's outcome, with the file's own details. */
const toRow = (entry: ScriptImportEntry, device: ScriptDevice | undefined): ImportRow<ScriptImportOutcome> => ({
  index: entry.index,
  outcome: entry.outcome,
  name: entry.name,
  tag: OUTCOME_LABELS[entry.outcome],
  details: [
    entry.reason,
    device?.area,
    [device?.manufacturer, device?.model].filter(Boolean).join(' '),
    entry.id ? `id ${entry.id}${entry.source ? ` from ${entry.source}` : ''}` : null,
  ],
  pickable: PICKABLE.has(entry.outcome),
});

/**
 * Settings › Integrations › Your own scripts: a list of devices in the scripts' short form,
 * imported from a file. Each is matched to what's saved; pick the ones to import.
 */
export function DeviceListImport({ banner }: { banner: Banner }) {
  const { runAction, setMessage } = banner;
  const importDevices = useImportDevices();
  // Each chosen file has its own number, so its preview is never another file's.
  const filesChosen = useRef(0);
  const [file, setFile] = useState<{ id: number; name: string; devices: ScriptDevice[] } | null>(null);
  const [strategy, setStrategy] = useState<ImportStrategy>('skip');
  // The system the file's ids come from, for devices that don't name their own, as a script
  // sends it in ?source=. Typed into a draft,
  // and checked against what's saved once the field is left or Enter is pressed.
  const [source, setSource] = useState('');
  const [sourceDraft, setSourceDraft] = useState('');
  const trimmedSource = sourceDraft.trim();
  const sourceValid = ExternalSourceSchema.safeParse(trimmedSource).success;
  const sourceDirty = !sourceValid || trimmedSource.toLowerCase() !== source;
  const applySource = () => {
    if (sourceValid) setSource(trimmedSource.toLowerCase());
  };
  const previewQuery = useDeviceListPreview(file, strategy, source);
  const preview = previewQuery.data ?? null;
  const alreadySaved = preview?.entries.filter((e) => ALREADY_SAVED.has(e.outcome)).length ?? 0;

  const chooseFile = (chosen: File) =>
    runAction('That isn’t a list of devices', async () => {
      let devices: ScriptDevice[];
      try {
        devices = ScriptImportRequestSchema.parse(JSON.parse(await chosen.text()));
      } catch {
        throw new Error(`${chosen.name} isn’t a list of devices. The format is under “A list of devices” below.`);
      }
      filesChosen.current += 1;
      setStrategy('skip');
      setSource('');
      setSourceDraft('');
      setFile({ id: filesChosen.current, name: chosen.name, devices });
    });

  const cancel = () => setFile(null);

  const runImport = (picked: number[]) =>
    runAction('The import failed', async () => {
      if (!file) return;
      // Saved devices with an id go too, though nothing about them changes: the import links
      // the id to them, as when a script sends the same file, so later runs find them by it.
      const linkOnly = (preview?.entries ?? [])
        .filter((e) => (e.outcome === 'saved' || e.outcome === 'inTrash') && e.id)
        .map((e) => e.index);
      const indexes = [...new Set([...picked, ...linkOnly])].sort((a, b) => a - b);
      const res = await importDevices.mutateAsync({ devices: indexes.map((i) => file.devices[i]!), strategy, source });
      const done = [
        res.counts.new ? `${plural(res.counts.new, 'device')} added` : null,
        res.counts.updated ? `${res.counts.updated} updated` : null,
        res.counts.restored ? `${res.counts.restored} back from Trash` : null,
        res.areasCreated ? plural(res.areasCreated, 'new area') : null,
        res.categoriesCreated ? plural(res.categoriesCreated, 'new category', 'new categories') : null,
      ].filter(Boolean);
      setMessage(`Imported${done.length ? `: ${done.join(', ')}` : ''}.`);
      // Only this file's preview closes: not one chosen since.
      setFile((current) => (current?.id === file.id ? null : current));
    });

  return (
    <SettingsGroup title="Import a list of devices">
      {!file ? (
        <>
          <p className="text-soft leading-relaxed">
            A file your script wrote, in the format under <span className="font-medium">A list of devices</span> below.
            Each device is matched to the ones you have, and you’ll pick which to import first.
          </p>
          <FileDropZone
            accept="application/json,.json"
            title="Drop a list of devices (.json) here, or click to choose it"
            hint="Nothing is saved until you’ve picked the devices."
            inputLabel="Choose a list of devices"
            onFile={(f) => void chooseFile(f)}
          />
        </>
      ) : (
        <ImportPreview
          key={file.id}
          fileName={file.name}
          count={plural(file.devices.length, 'device')}
          pending={previewQuery.isPending}
          stale={previewQuery.isPlaceholderData || sourceDirty}
          error={previewQuery.error}
          rows={preview?.entries.map((e) => toRow(e, file.devices[e.index])) ?? null}
          sections={SECTIONS}
          empty="The file has no devices."
          nothingToImport="Nothing in this file would change anything."
          options={
            <>
              {file.devices.some((d) => d.id && d.source == null) && (
                <Field htmlFor="device-list-source" label="Default source" hint="(optional)">
                  <TextInput
                    id="device-list-source"
                    size="sm"
                    value={sourceDraft}
                    placeholder="homeassistant"
                    aria-invalid={!sourceValid}
                    aria-describedby="device-list-source-note"
                    onChange={(e) => setSourceDraft(e.target.value)}
                    onBlur={applySource}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') applySource();
                    }}
                  />
                  <p
                    id="device-list-source-note"
                    className={sourceValid ? 'mt-1 text-muted' : 'mt-1 text-red-600 dark:text-red-400'}>
                    {sourceValid
                      ? 'The system the ids come from, for devices that don’t give their own source. Each source’s ids are kept apart.'
                      : 'A source is up to 100 letters, digits, “.”, “-” or “_”.'}
                  </p>
                </Field>
              )}
              {alreadySaved > 0 && (
                <ExistingDevicesChoice
                  name="device-list-strategy"
                  value={strategy}
                  onChange={setStrategy}
                  overwriteLabel="Update them with the file’s details"
                  overwriteHint="Only what the file has is changed. Codes are added, never removed. Devices in Trash come back."
                />
              )}
            </>
          }
          importing={importDevices.isPending}
          onImport={(picked) => void runImport(picked)}
          onCancel={cancel}
        />
      )}
    </SettingsGroup>
  );
}
