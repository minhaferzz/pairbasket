import { SOURCE_URL } from '@pairbasket/shared';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AddressSheet } from '@/components/AddressSheet';
import { useLock } from '@/components/AppLock';
import { Columns, capped, useColumnsWidth } from '@/components/Layout';
import { Button, Row, Section } from '@/components/ui';
import { type Colors, useStyles, useTheme } from '@/theme';
import type { ThemePreference } from '@/lib/storage';
import { useSyncStatus, useVault } from '@/vault';
import { here } from '@/lib/hardware';

/** Where PairBasket's source lives (also in the web app, README and store listing). */
function when(iso: string | null): string {
  if (!iso) return 'not yet';
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? `today at ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function SettingsScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { mode, connection, snapshot, sync, disconnect, setAddress, phoneLookup, setPhoneLookup, listBackups } =
    useVault();
  const { route, online, pendingChanges, lastSyncedAt, syncing, lastSyncError, revoked } = useSyncStatus();
  // The server's backups that can be restored from, for the count beside Backups. Fetched
  // each time Settings shows; none without a server, or while it can't be reached.
  const [backupCount, setBackupCount] = useState<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (mode !== 'server' || revoked) return;
      let live = true;
      listBackups().then(
        (list) => live && setBackupCount(list.filter((b) => b.available).length),
        () => live && setBackupCount(null)
      );
      return () => {
        live = false;
      };
    }, [mode, revoked, listBackups])
  );
  const [editing, setEditing] = useState<'home' | 'away' | null>(null);
  const { prefs, setRequireBiometrics, unlockNames } = useLock();
  const { preference, setPreference } = useTheme();
  const [lockBusy, setLockBusy] = useState(false);
  const pageWidth = useColumnsWidth();

  const toggleLock = async (on: boolean) => {
    setLockBusy(true);
    const result = await setRequireBiometrics(on);
    setLockBusy(false);
    // Cancelling the check just leaves the lock off; only a missing lock needs explaining.
    if (result === 'no-lock')
      Alert.alert('Couldn’t turn on the lock', `Set up ${unlockNames.setUp} on this ${here()} first.`);
  };

  const confirmDisconnect = () =>
    Alert.alert(
      'Stop syncing?',
      `Your devices stay on this ${here()} and on PairBasket; they just stop syncing, and the key is removed from this ${here()}.${
        pendingChanges
          ? ` ${pendingChanges === 1 ? '1 change hasn’t' : `${pendingChanges} changes haven’t`} reached PairBasket yet and will stay only on this ${here()}.`
          : ''
      }`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Stop syncing', style: 'destructive', onPress: () => void disconnect() },
      ]
    );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      {/* Automatic insets keep the end of the list clear of the floating iOS 26 tab bar. */}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, capped(pageWidth)]}>
        <Text style={styles.title} accessibilityRole="header">
          Settings
        </Text>

        {/* Two columns on a tablet: the app and its data on the left; the server, the lock and
            About on the right. A phone shows the same sections in the same order, one column. */}
        <Columns
          gap={GAP}
          left={
            <>
              <Section title="General" footer="Matter devices only. The code itself is never sent.">
                <View style={styles.themeRow}>
                  <Text style={styles.themeLabel}>Theme</Text>
                  <View style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel="Theme">
                    {(['system', 'light', 'dark'] as ThemePreference[]).map((p) => (
                      <Pressable
                        key={p}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: preference === p }}
                        onPress={() => setPreference(p)}
                        style={[styles.segment, preference === p && styles.segmentOn]}>
                        <Text style={[styles.segmentText, preference === p && styles.segmentTextOn]}>
                          {p === 'system' ? 'System' : p === 'light' ? 'Light' : 'Dark'}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
                <Row label="Look up maker and model" last>
                  <Switch
                    trackColor={{ false: colors.switchOff, true: colors.accent }}
                    thumbColor="#ffffff"
                    value={phoneLookup}
                    onValueChange={(v) => void setPhoneLookup(v)}
                    accessibilityLabel="Look up maker and model"
                    accessibilityHint="For new Matter devices, from the CSA’s public product list"
                  />
                </Row>
              </Section>

              <Section title="Data">
                <Row label="Areas" value={String(snapshot.areas.length)} onPress={() => router.push('/lists/areas')} />
                <Row
                  label="Categories"
                  value={String(snapshot.categories.length)}
                  onPress={() => router.push('/lists/categories')}
                />
                <Row label="Tags" value={String(snapshot.tags.length)} onPress={() => router.push('/lists/tags')} />
                <Row
                  label="Backups"
                  value={mode === 'server' && !revoked && backupCount !== null ? String(backupCount) : undefined}
                  onPress={() => router.push('/backups')}
                />
                <Row label="Trash" value={String(snapshot.trashCount)} onPress={() => router.push('/trash')} last />
              </Section>
            </>
          }
          right={
            <>
              {mode === 'local' ? (
                <Section
                  title="Server"
                  footer={`Optional. If you run PairBasket on your own server, connect it to sync this ${here()}’s codes with it and the web app.`}>
                  <View style={styles.status}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View style={[styles.dot, { backgroundColor: colors.green }]} />
                        <Text style={styles.statusText}>On this {here()}</Text>
                      </View>
                      <Text style={styles.sub}>Your codes are saved on this {here()} only.</Text>
                    </View>
                  </View>
                  <Row label="Connect a server" onPress={() => router.push('/connect')} last />
                </Section>
              ) : (
                <Section title="Connection">
                  <View style={styles.status}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View
                          style={[styles.dot, { backgroundColor: route && !revoked ? colors.green : colors.amber }]}
                        />
                        <Text style={styles.statusText}>
                          {revoked
                            ? 'Disconnected'
                            : !route
                              ? online === false
                                ? 'Can’t reach PairBasket'
                                : 'Not connected'
                              : route.name === 'home'
                                ? 'Connected at home'
                                : 'Connected away from home'}
                        </Text>
                      </View>
                      <Text style={styles.sub} numberOfLines={4}>
                        {revoked
                          ? `This ${here()} was disconnected in the web app. Your codes are safe here${
                              pendingChanges ? ', and changes made since will sync once it’s connected again' : ''
                            }.`
                          : lastSyncError && !syncing
                            ? lastSyncError
                            : `Synced ${when(lastSyncedAt)}`}
                      </Text>
                    </View>
                    {revoked ? (
                      <Button
                        title="Connect again"
                        tone="primary"
                        style={styles.syncButton}
                        onPress={() => router.push('/connect')}
                      />
                    ) : (
                      <Button
                        title={syncing ? 'Syncing' : 'Sync now'}
                        busy={syncing}
                        disabled={syncing}
                        style={styles.syncButton}
                        onPress={() => void sync()}
                      />
                    )}
                  </View>
                  <Row
                    label="Home address"
                    value={connection?.serverUrl.replace(/^https?:\/\//, '')}
                    onPress={() => setEditing('home')}
                  />
                  <Row
                    label="Away address"
                    value={connection?.awayUrl ? connection.awayUrl.replace(/^https?:\/\//, '') : 'Add'}
                    onPress={() => setEditing('away')}
                  />
                  {pendingChanges ? <Row label="Changes waiting to sync" value={String(pendingChanges)} /> : null}
                  <Row
                    label="Open web app"
                    onPress={() => {
                      const url = route?.url ?? connection?.serverUrl;
                      if (url) void WebBrowser.openBrowserAsync(url);
                    }}
                  />
                  <Row label="Stop syncing" destructive onPress={confirmDisconnect} last />
                </Section>
              )}

              <Section
                title="Security"
                footer={mode === 'server' ? `Your key is kept in the ${here()}’s secure storage.` : undefined}>
                <Row label={unlockNames.label} last>
                  <Switch
                    trackColor={{ false: colors.switchOff, true: colors.accent }}
                    thumbColor="#ffffff"
                    value={prefs.requireBiometrics}
                    disabled={lockBusy}
                    onValueChange={(v) => void toggleLock(v)}
                    accessibilityLabel={unlockNames.label}
                  />
                </Row>
              </Section>
              <Section title="About" footer="PairBasket is free and open source, under the Apache License 2.0.">
                <Row label="Version" value={Constants.expoConfig?.version ?? ''} />
                <Row label="Source code" onPress={() => void WebBrowser.openBrowserAsync(SOURCE_URL)} />
                <Row label="Open source licenses" onPress={() => router.push('/licenses')} last />
              </Section>
            </>
          }
        />
      </ScrollView>
      <AddressSheet
        kind={editing ?? 'away'}
        visible={editing !== null}
        initial={(editing === 'home' ? connection?.serverUrl : connection?.awayUrl) ?? ''}
        onClose={() => setEditing(null)}
        onSave={(url) => setAddress(editing ?? 'away', url)}
      />
    </SafeAreaView>
  );
}

/** The space between sections (and between the two columns on a tablet). */
const GAP = 22;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: GAP, paddingBottom: 48 },
    title: { fontSize: 34, fontWeight: '700', color: colors.text },
    status: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    dot: { width: 8, height: 8, borderRadius: 4 },
    statusText: { color: colors.text, fontSize: 16, fontWeight: '600' },
    sub: { color: colors.textMuted, fontSize: 14 },
    syncButton: { minHeight: 36, paddingHorizontal: 14 },
    themeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingLeft: 14,
      paddingRight: 8,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    themeLabel: { color: colors.text, fontSize: 16 },
    segments: {
      flex: 1,
      flexDirection: 'row',
      gap: 2,
      padding: 3,
      borderRadius: 10,
      backgroundColor: colors.surfaceRaised,
    },
    segment: { flex: 1, minHeight: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    segmentOn: { backgroundColor: colors.accent },
    segmentText: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
    segmentTextOn: { color: colors.onAccent },
  });
