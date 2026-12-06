import {
  describeImport,
  describeSchedule,
  formatSize,
  formatWhen,
  type BackupLogItem,
  type ImportSummary,
} from '@pairbasket/shared';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, Download, FileArchive, FileJson, FileSpreadsheet, Upload } from 'lucide-react-native';

import { readable } from '@/components/Layout';
import { Button } from '@/components/ui';
import { NetworkError, type ServerSettings } from '@/lib/api';
import { chooseBackupFile } from '@/lib/serverFiles';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';
import { here } from '@/lib/hardware';

/** How many backups are listed before "Show all", as on the web app. */
const FIRST = 5;

const today = () => new Date().toISOString().slice(0, 10);

const DOWNLOADS = [
  {
    format: 'json',
    Icon: FileJson,
    title: 'Backup',
    type: '.json',
    mime: 'application/json',
    detail: 'Your devices, areas, categories and tags.',
  },
  {
    format: 'zip',
    Icon: FileArchive,
    title: 'With photos',
    type: '.zip',
    mime: 'application/zip',
    detail: 'The same, plus sticker and device photos.',
  },
  {
    format: 'csv',
    Icon: FileSpreadsheet,
    title: 'Spreadsheet',
    type: '.csv',
    mime: 'text/csv',
    detail: 'One row per code, for a spreadsheet or password manager.',
  },
] as const;

/**
 * Settings › Backups, as on the web app: the server's automatic backups (and one made now),
 * a copy to download, and restoring from a backup file. Downloads open the share sheet.
 * With the vault on the phone there's no schedule: copies are made here, and restoring fills
 * the phone's vault.
 */
export default function BackupsScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const { mode, getServerSettings, listBackups, backUpNow, restoreBackup, shareServerFile, sharePhoneCopy } =
    useVault();
  const onPhone = mode === 'local';
  // The phone makes the backup and the spreadsheet itself; it keeps no photos to zip yet.
  const downloads = onPhone ? DOWNLOADS.filter((d) => d.format !== 'zip') : DOWNLOADS;
  const [settings, setSettings] = useState<ServerSettings | null>(null);
  const [backups, setBackups] = useState<BackupLogItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [restoring, setRestoring] = useState<{ name: string; bundle: unknown } | null>(null);
  const [strategy, setStrategy] = useState<'skip' | 'overwrite'>('skip');
  const [preview, setPreview] = useState<ImportSummary | null>(null);

  const load = useCallback(async () => {
    if (onPhone) {
      setError(null);
      return;
    }
    try {
      const [s, list] = await Promise.all([getServerSettings(), listBackups()]);
      setSettings(s);
      setBackups(list);
      setError(null);
    } catch (err) {
      setError(
        err instanceof NetworkError
          ? 'Backups live on your server, and it can’t be reached right now.'
          : err instanceof Error
            ? err.message
            : 'Couldn’t load backups.'
      );
    }
  }, [getServerSettings, listBackups, onPhone]);

  useEffect(() => {
    // Loading on open is the point of this screen; the state is set after the request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  /** Runs one action at a time, its failure shown as an alert. */
  const run = async (key: string, failure: string, action: () => Promise<void>) => {
    setBusy(key);
    setMessage(null);
    try {
      await action();
    } catch (err) {
      Alert.alert(failure, err instanceof Error ? err.message : 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  const makeBackup = () =>
    run('now', 'The backup failed', async () => {
      const res = await backUpNow();
      if (res.status !== 'success') throw new Error(res.errorMessage ?? 'Unknown error.');
      setMessage('Backup saved.');
      setBackups(await listBackups());
    });

  // The vault as .json. (The database copy holds the server's API key, so it downloads only
  // in the web app.)
  const downloadBackup = (b: BackupLogItem) =>
    void run(b.id, 'Couldn’t download the backup', () =>
      shareServerFile(
        `/api/v1/backups/${encodeURIComponent(b.id)}/download?format=json`,
        `pairbasket-backup-${b.createdAt.slice(0, 10)}.json`,
        'application/json'
      )
    );

  const runPreview = (bundle: unknown, next: 'skip' | 'overwrite') =>
    run('preview', 'That file couldn’t be checked', async () => {
      // The last preview was for the other choice: don't leave it showing (and Restore on) if
      // this one fails.
      setPreview(null);
      try {
        setPreview(await restoreBackup(bundle, { dryRun: true, strategy: next }));
      } catch (err) {
        setRestoring(null);
        throw err;
      }
    });

  const chooseFile = () =>
    run('choose', 'That isn’t a PairBasket backup file', async () => {
      const picked = await chooseBackupFile();
      if (!picked) return;
      let bundle: unknown;
      try {
        bundle = JSON.parse(picked.text);
      } catch {
        throw new Error(`${picked.name} isn’t a PairBasket backup file. Choose a .json file made by Download a copy.`);
      }
      setPreview(null);
      setRestoring({ name: picked.name, bundle });
      try {
        setPreview(await restoreBackup(bundle, { dryRun: true, strategy }));
      } catch (err) {
        // Back to Choose file, rather than a spinner that never ends.
        setRestoring(null);
        throw err;
      }
    });

  const changeStrategy = (next: 'skip' | 'overwrite') => {
    setStrategy(next);
    if (restoring) void runPreview(restoring.bundle, next);
  };

  const cancelRestore = () => {
    setRestoring(null);
    setPreview(null);
  };

  const confirmRestore = () =>
    run('restore', 'The restore failed', async () => {
      if (!restoring) return;
      const res = await restoreBackup(restoring.bundle, { dryRun: false, strategy });
      const done = [
        res.added ? `${res.added} added` : null,
        res.updated ? `${res.updated} updated` : null,
        res.restored ? `${res.restored} back from Trash` : null,
        res.skipped ? `${res.skipped} left as they were` : null,
      ].filter(Boolean);
      setMessage(`Restored from ${restoring.name}${done.length ? `: ${done.join(', ')}` : ''}.`);
      cancelRestore();
    });

  // Successful backups whose files are gone (older than the kept few) aren't worth listing.
  const listed = (backups ?? []).filter((b) => b.available || b.status !== 'success');
  const shown = showAll ? listed : listed.slice(0, FIRST);
  const existing = preview ? preview.updated + preview.skipped : 0;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[styles.content, readable]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          tintColor={colors.textMuted}
        />
      }>
      {error ? <Text style={styles.warning}>{error}</Text> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}

      {onPhone ? (
        <>
          <Text style={styles.heading}>Keep a copy</Text>
          <View style={styles.card}>
            <Text style={styles.body}>
              Your codes are saved only on this {here()}. Now and then, save a Backup .json below to Files or a cloud
              drive, so a lost or reset {here()} doesn’t take them with it.
            </Text>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.heading}>Automatic backups</Text>
          <View style={styles.card}>
            <Text style={styles.body}>
              {settings
                ? `${describeSchedule(settings.autoBackupCron)}, the server saves a backup and keeps the newest ${settings.autoBackupRetention}.`
                : 'The server saves a backup on a schedule.'}
            </Text>
            <Button
              title={busy === 'now' ? 'Backing up…' : 'Back up now'}
              tone="primary"
              busy={busy === 'now'}
              disabled={!!busy || !!error}
              onPress={() => void makeBackup()}
            />
            {backups === null && !error ? (
              <ActivityIndicator color={colors.textMuted} />
            ) : listed.length === 0 ? (
              <Text style={styles.sub}>No backups yet.</Text>
            ) : (
              <View>
                {shown.map((b) => {
                  const size = formatSize(b.sizeBytes);
                  return (
                    <View key={b.id} style={styles.backupRow}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.backupWhen}>{formatWhen(b.createdAt)}</Text>
                        {b.status === 'success' ? (
                          <Text style={styles.sub}>
                            {b.kind === 'scheduled' ? 'Automatic' : 'Made by hand'}
                            {size ? ` · ${size}` : ''}
                          </Text>
                        ) : (
                          <View style={{ flexDirection: 'row', gap: 4, alignItems: 'flex-start' }}>
                            <AlertCircle size={14} color={colors.red} style={{ marginTop: 2 }} />
                            <Text style={[styles.sub, { color: colors.red, flex: 1 }]}>
                              Failed{b.errorMessage ? `: ${b.errorMessage}` : ''}
                            </Text>
                          </View>
                        )}
                      </View>
                      {b.available ? (
                        busy === b.id ? (
                          <ActivityIndicator color={colors.accentText} />
                        ) : (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Download the backup from ${formatWhen(b.createdAt)}`}
                            hitSlop={8}
                            disabled={!!busy}
                            onPress={() => downloadBackup(b)}
                            style={styles.iconButton}>
                            <Download size={20} color={colors.accentText} />
                          </Pressable>
                        )
                      ) : null}
                    </View>
                  );
                })}
                {listed.length > FIRST ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setShowAll((v) => !v)}
                    style={{ paddingTop: 10 }}>
                    <Text style={styles.link}>{showAll ? 'Show fewer' : `Show all ${listed.length}`}</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
            <Text style={styles.sub}>
              Change the schedule with AUTO_BACKUP_CRON and AUTO_BACKUP_RETENTION on the container.
            </Text>
          </View>
        </>
      )}

      <Text style={styles.heading}>Download a copy</Text>
      <View style={[styles.card, { padding: 0, gap: 0 }]}>
        {downloads.map((d, i) => (
          <Pressable
            key={d.format}
            accessibilityRole="button"
            accessibilityLabel={`Download ${d.title} (${d.type})`}
            disabled={!!busy || !!error}
            onPress={() =>
              void run(d.format, 'Couldn’t download the copy', () =>
                onPhone && d.format !== 'zip'
                  ? sharePhoneCopy(d.format)
                  : shareServerFile(
                      `/api/v1/export?format=${d.format}`,
                      `pairbasket-export-${today()}${d.type}`,
                      d.mime
                    )
              )
            }
            style={({ pressed }) => [
              styles.downloadRow,
              i < downloads.length - 1 && styles.divider,
              pressed && { backgroundColor: colors.menuPressed },
            ]}>
            <d.Icon size={20} color={colors.accentText} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.downloadTitle}>
                {d.title} <Text style={styles.sub}>{d.type}</Text>
              </Text>
              <Text style={styles.sub}>{d.detail}</Text>
            </View>
            {busy === d.format ? <ActivityIndicator color={colors.accentText} /> : null}
          </Pressable>
        ))}
      </View>

      <Text style={styles.heading}>Restore from a backup</Text>
      <View style={styles.card}>
        {!restoring ? (
          <>
            <Text style={styles.body}>
              Choose a Backup .json, or the vault.json inside a With photos .zip (photos aren’t brought back). You’ll
              see what it would change before anything is saved. A Spreadsheet .csv can’t be used here.
            </Text>
            <Button
              title="Choose file"
              icon={
                busy === 'choose' ? <ActivityIndicator color={colors.text} /> : <Upload size={17} color={colors.text} />
              }
              disabled={!!busy || !!error}
              onPress={() => void chooseFile()}
            />
          </>
        ) : (
          <>
            <Text style={styles.backupWhen}>
              {restoring.name}
              {preview ? (
                <Text style={styles.sub}>
                  {' '}
                  · {preview.totalInFile} {preview.totalInFile === 1 ? 'device' : 'devices'}
                </Text>
              ) : null}
            </Text>
            {existing > 0 ? (
              <View style={{ gap: 6 }} accessibilityRole="radiogroup">
                <Text style={styles.body}>For devices you already have</Text>
                {(
                  [
                    ['skip', 'Keep what you have'],
                    ['overwrite', 'Replace with the backup’s version'],
                  ] as const
                ).map(([value, label]) => (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: strategy === value }}
                    onPress={() => changeStrategy(value)}
                    style={styles.radioRow}>
                    <View style={[styles.radio, strategy === value && styles.radioOn]}>
                      {strategy === value ? <View style={styles.radioDot} /> : null}
                    </View>
                    <Text style={styles.body}>{label}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {preview ? (
              <View style={styles.preview}>
                {describeImport(preview).map((line) => (
                  <Text key={line} style={styles.body}>
                    • {line}
                  </Text>
                ))}
              </View>
            ) : (
              <ActivityIndicator color={colors.textMuted} />
            )}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button
                title="Restore"
                tone="primary"
                style={{ flex: 1 }}
                busy={busy === 'restore'}
                disabled={!preview || !!busy}
                onPress={() => void confirmRestore()}
              />
              <Button title="Cancel" style={{ flex: 1 }} disabled={busy === 'restore'} onPress={cancelRestore} />
            </View>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: 8, paddingBottom: 48 },
    heading: {
      color: colors.textMuted,
      fontSize: 13,
      fontWeight: '600',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginTop: 12,
      marginLeft: 12,
    },
    card: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 14,
      gap: 12,
      overflow: 'hidden',
    },
    body: { color: colors.text, fontSize: 15, lineHeight: 21 },
    sub: { color: colors.textMuted, fontSize: 14, lineHeight: 19 },
    warning: { color: colors.amber, fontSize: 14, lineHeight: 19 },
    message: { color: colors.green, fontSize: 14, lineHeight: 19 },
    link: { color: colors.accentText, fontSize: 15, fontWeight: '600' },
    backupRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    backupWhen: { color: colors.text, fontSize: 15, fontWeight: '600' },
    iconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    downloadRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
    divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    downloadTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
    radioRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
    radio: {
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: colors.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioOn: { borderColor: colors.accent },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
    preview: {
      gap: 4,
      padding: 12,
      borderRadius: 12,
      backgroundColor: colors.accentTint,
      borderWidth: 1,
      borderColor: colors.accentBorder,
    },
  });
