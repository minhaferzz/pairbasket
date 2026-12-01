import type { ExportBundle } from '@mattervault/shared';
import { AlertCircle, Download, FileJson, FileSpreadsheet, FileArchive, HardDrive, Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api, type BackupLogItem, type ImportSummary, type SettingsState } from '../lib/api.js';
import { describeImport, describeSchedule, formatSize, formatWhen } from '../lib/backupText.js';
import { ActionMenu } from './ActionMenu.js';

interface BackupsSectionProps {
  settings: SettingsState | null;
  onSettingsChange: (next: SettingsState) => void;
  backups: BackupLogItem[];
  /** Re-reads the list of backups. */
  onBackupsChanged: () => Promise<void>;
  /** The page's error handling: failures land in its banner. */
  runAction: (fallback: string, fn: () => Promise<void>) => Promise<void>;
  setMessage: (message: string | null) => void;
  /** The vault changed (an import): the app reloads its devices. */
  onChanged: () => void;
}

/** How many backups are listed before "Show all". */
const FIRST = 5;

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 dark:border-[#263148] bg-white dark:bg-[#121826] p-4 space-y-3">
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
    </section>
  );
}

const DOWNLOADS = [
  {
    href: '/api/v1/export?format=json',
    icon: <FileJson className="w-4 h-4" />,
    title: 'Vault backup (.json)',
    detail: 'Every device, area, category and tag, without photos. Restore it below.',
  },
  {
    href: '/api/v1/export?format=zip',
    icon: <FileArchive className="w-4 h-4" />,
    title: 'Backup with photos (.zip)',
    detail:
      'The same, plus sticker and device photos. To restore, unzip it and choose the vault.json inside; photos aren’t restored.',
  },
  {
    href: '/api/v1/export?format=csv',
    icon: <FileSpreadsheet className="w-4 h-4" />,
    title: 'Spreadsheet (.csv)',
    detail: 'One row per code, for a spreadsheet or password manager. It can’t be restored.',
  },
];

/**
 * Settings › Backups, in four plain questions: what's backed up automatically, how to download
 * a copy, how to restore one, and the live copy other backup tools can pick up.
 */
export function BackupsSection({
  settings,
  onSettingsChange,
  backups,
  onBackupsChanged,
  runAction,
  setMessage,
  onChanged,
}: BackupsSectionProps) {
  const [showAll, setShowAll] = useState(false);
  const [importFile, setImportFile] = useState<{ name: string; bundle: ExportBundle } | null>(null);
  const [strategy, setStrategy] = useState<'skip' | 'overwrite'>('skip');
  const [preview, setPreview] = useState<ImportSummary | null>(null);
  const [busy, setBusy] = useState(false);

  // Successful backups whose files are gone (older than the kept few) aren't worth listing.
  const listed = backups.filter((b) => b.available || b.status !== 'success');
  const shown = showAll ? listed : listed.slice(0, FIRST);

  const backUpNow = () =>
    runAction('The backup failed', async () => {
      setBusy(true);
      try {
        const res = await api.runBackupNow();
        if (res.status !== 'success') throw new Error(`The backup failed: ${res.errorMessage ?? 'unknown error'}`);
        setMessage('Backed up your vault.');
        await onBackupsChanged();
      } finally {
        setBusy(false);
      }
    });

  /** The dry run is what the preview shows, so it's rerun whenever the choice changes. */
  const runPreview = (bundle: ExportBundle, nextStrategy: 'skip' | 'overwrite') =>
    runAction('That file couldn’t be checked', async () => {
      setPreview(await api.importBundle(bundle, { dryRun: true, strategy: nextStrategy }));
    });

  const chooseFile = (file: File) =>
    runAction('That isn’t a MatterVault backup file', async () => {
      setPreview(null);
      let bundle: ExportBundle;
      try {
        bundle = JSON.parse(await file.text()) as ExportBundle;
      } catch {
        throw new Error(`${file.name} isn’t a MatterVault backup file. Choose a .json file made by Download a copy.`);
      }
      setImportFile({ name: file.name, bundle });
      await runPreview(bundle, strategy);
    });

  const changeStrategy = (next: 'skip' | 'overwrite') => {
    setStrategy(next);
    if (importFile) void runPreview(importFile.bundle, next);
  };

  const cancelImport = () => {
    setImportFile(null);
    setPreview(null);
  };

  const runImport = () =>
    runAction('The restore failed', async () => {
      if (!importFile) return;
      const res = await api.importBundle(importFile.bundle, { dryRun: false, strategy });
      const done = [
        res.added ? `${res.added} added` : null,
        res.updated ? `${res.updated} updated` : null,
        res.restored ? `${res.restored} back from Trash` : null,
        res.skipped ? `${res.skipped} left as they were` : null,
      ].filter(Boolean);
      setMessage(`Restored from ${importFile.name}${done.length ? `: ${done.join(', ')}` : ''}.`);
      cancelImport();
      onChanged();
    });

  const existing = preview ? preview.updated + preview.skipped : 0;

  return (
    <div className="space-y-4">
      <Group title="Automatic backups">
        <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
          {settings
            ? `${describeSchedule(settings.autoBackupCron)}, the server saves a backup of your vault and keeps the newest ${settings.autoBackupRetention}.`
            : 'The server saves a backup of your vault on a schedule.'}{' '}
          <span className="text-slate-500 dark:text-slate-400">
            Change this with AUTO_BACKUP_CRON and AUTO_BACKUP_RETENTION on the container.
          </span>
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void backUpNow()}
          className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <HardDrive className="w-3.5 h-3.5" /> {busy ? 'Backing up…' : 'Back up now'}
        </button>

        {listed.length === 0 ? (
          <p className="text-slate-500 dark:text-slate-400">No backups yet.</p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-[#263148] border-t border-slate-200 dark:border-[#263148]">
            {shown.map((b) => {
              const size = formatSize(b.sizeBytes);
              return (
                <li key={b.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{formatWhen(b.createdAt)}</div>
                    {b.status === 'success' ? (
                      <div className="text-slate-500 dark:text-slate-400">
                        {b.kind === 'scheduled' ? 'Automatic' : 'Made by hand'}
                        {size ? ` · ${size}` : ''}
                      </div>
                    ) : (
                      <div className="text-red-600 dark:text-red-400 flex items-start gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
                        <span>Failed{b.errorMessage ? `: ${b.errorMessage}` : ''}</span>
                      </div>
                    )}
                  </div>
                  {b.available && (
                    <ActionMenu
                      label="Download"
                      icon={<Download className="w-3.5 h-3.5" />}
                      align="right"
                      items={[
                        {
                          key: 'json',
                          label: 'Vault backup (.json)',
                          description: 'Restore it here, under Restore from a backup.',
                          href: `/api/v1/backups/${b.id}/download?format=json`,
                        },
                        {
                          key: 'db',
                          label: 'Database (.db)',
                          description: 'The server’s own database file, for restoring the server by hand.',
                          href: `/api/v1/backups/${b.id}/download?format=db`,
                        },
                      ]}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {listed.length > FIRST && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            {showAll ? 'Show fewer' : `Show all ${listed.length}`}
          </button>
        )}
      </Group>

      <Group title="Download a copy">
        <ul className="space-y-2">
          {DOWNLOADS.map((d) => (
            <li key={d.href}>
              <a
                href={d.href}
                className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#263148] hover:border-blue-500 hover:bg-blue-500/5"
              >
                <span className="text-blue-600 dark:text-blue-400 mt-0.5">{d.icon}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{d.title}</span>
                  <span className="block text-slate-500 dark:text-slate-400">{d.detail}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </Group>

      <Group title="Restore from a backup">
        {!importFile ? (
          <>
            <p className="text-slate-600 dark:text-slate-300">
              Choose a vault backup (.json). You’ll see what it would change before anything is saved.
            </p>
            <label className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Choose file</span>
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                aria-label="Choose a backup file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void chooseFile(f);
                }}
              />
            </label>
          </>
        ) : (
          <div className="space-y-3">
            <div className="text-sm">
              <span className="font-medium">{importFile.name}</span>
              {preview && (
                <span className="text-slate-500 dark:text-slate-400">
                  {' '}
                  · {preview.totalInFile} {preview.totalInFile === 1 ? 'device' : 'devices'}
                </span>
              )}
            </div>

            {existing > 0 && (
              <fieldset className="space-y-1.5">
                <legend className="font-medium mb-1">For devices already in your vault</legend>
                {(
                  [
                    ['skip', 'Keep what’s in the vault'],
                    ['overwrite', 'Replace with the backup’s version'],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="import-strategy"
                      checked={strategy === value}
                      onChange={() => changeStrategy(value)}
                      className="accent-blue-600"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </fieldset>
            )}

            {preview && (
              <ul className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 space-y-1 list-disc pl-7">
                {describeImport(preview).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={!preview}
                onClick={() => void runImport()}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
              >
                Restore
              </button>
              <button
                type="button"
                onClick={cancelImport}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#263148] font-medium cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </Group>

      {settings && (
        <Group title="Copy for other backup tools">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <span className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Keeps a readable copy of your vault at <code className="font-mono">/data/vault.json</code>, updated after
              every change, for tools that back up the data folder (such as Unraid’s Appdata Backup).
              {settings.autoJsonMirror && settings.mirrorLastSyncedAt && (
                <span className="block text-slate-500 dark:text-slate-400 mt-1">
                  Last updated: {formatWhen(settings.mirrorLastSyncedAt)}
                </span>
              )}
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label="Keep vault.json up to date"
              checked={settings.autoJsonMirror}
              onChange={(e) => {
                const checked = e.target.checked;
                void runAction('That setting couldn’t be saved', async () => {
                  onSettingsChange(await api.updateSettings({ autoJsonMirror: checked }));
                });
              }}
              className="accent-blue-600 mt-1 shrink-0"
            />
          </label>
        </Group>
      )}
    </div>
  );
}
