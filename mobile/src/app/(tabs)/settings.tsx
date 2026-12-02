import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AddressSheet } from '@/components/AddressSheet';
import { useLock } from '@/components/AppLock';
import { Button, Row, Section } from '@/components/ui';
import { type Colors, useStyles, useTheme } from '@/theme';
import type { ThemePreference } from '@/lib/storage';
import { useVault } from '@/vault';

/** Where PairBasket's source lives (also in the web app, README and store listing). */
const SOURCE_URL = 'https://github.com/minhaferzz/pairbasket';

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
  const {
    mode,
    connection,
    route,
    online,
    snapshot,
    pendingChanges,
    lastSyncedAt,
    syncing,
    sync,
    disconnect,
    setAddress,
    lastSyncError,
    getServerSettings,
    updateServerSettings,
    phoneLookup,
    setPhoneLookup,
  } = useVault();
  // Server-wide settings (the same switches as the web app's Settings › General); null until read.
  const [lookup, setLookup] = useState<boolean | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      if (mode === 'local') return;
      getServerSettings()
        .then((s) => live && setLookup(s.dclLookupEnabled))
        .catch(() => undefined);
      return () => {
        live = false;
      };
    }, [getServerSettings, mode]),
  );

  const toggleLookup = async (on: boolean) => {
    setLookupBusy(true);
    setLookup(on);
    try {
      setLookup((await updateServerSettings({ dclLookupEnabled: on })).dclLookupEnabled);
    } catch (err) {
      setLookup(!on);
      Alert.alert('Couldn’t change the lookup', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setLookupBusy(false);
    }
  };
  const [editing, setEditing] = useState<'home' | 'away' | null>(null);
  const { prefs, setRequireBiometrics } = useLock();
  const { preference, setPreference } = useTheme();
  const [lockBusy, setLockBusy] = useState(false);
  const biometricName = Platform.OS === 'ios' ? 'Face ID' : 'fingerprint or face unlock';

  const toggleLock = async (on: boolean) => {
    setLockBusy(true);
    const ok = await setRequireBiometrics(on);
    setLockBusy(false);
    if (!ok && on)
      Alert.alert('Couldn’t turn on the lock', `Set up ${biometricName} or a passcode on this phone first.`);
  };

  const confirmDisconnect = () =>
    Alert.alert(
      'Stop syncing?',
      `Your devices stay on this phone and on PairBasket; they just stop syncing, and the key is removed from this phone.${
        pendingChanges
          ? ` ${pendingChanges === 1 ? '1 change hasn’t' : `${pendingChanges} changes haven’t`} reached PairBasket yet and will stay only on this phone.`
          : ''
      }`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Stop syncing', style: 'destructive', onPress: () => void disconnect() },
      ],
    );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      {/* Automatic insets keep the end of the list clear of the floating iOS 26 tab bar. */}
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          Settings
        </Text>

        <Section
          title="General"
          footer={
            mode === 'server'
              ? 'Look up maker and model sends only the maker and product numbers from a Matter code to the CSA’s public product list, never the code itself. The server’s switch is for the server and the web app.'
              : 'Look up maker and model sends only the maker and product numbers from a Matter code to the CSA’s public product list, never the code itself.'
          }>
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
          <Row label="Look up maker and model" last={mode === 'local'}>
            <Switch
              trackColor={{ false: colors.switchOff, true: colors.accent }}
              thumbColor="#ffffff"
              value={phoneLookup}
              onValueChange={(v) => void setPhoneLookup(v)}
              accessibilityLabel="Look up maker and model"
              accessibilityHint="For new Matter devices added on this phone, from the CSA’s public product list"
            />
          </Row>
          {mode === 'server' ? (
            <Row label="Server’s lookup" last>
              <Switch
                trackColor={{ false: colors.switchOff, true: colors.accent }}
                thumbColor="#ffffff"
                value={!!lookup}
                disabled={lookup === null || lookupBusy || online === false}
                onValueChange={(v) => void toggleLookup(v)}
                accessibilityLabel="Server’s maker and model lookup"
                accessibilityHint="For devices added on the server and in the web app"
              />
            </Row>
          ) : null}
        </Section>

        <Section title="Data">
          <Row label="Areas" value={String(snapshot.areas.length)} onPress={() => router.push('/lists/areas')} />
          <Row
            label="Categories"
            value={String(snapshot.categories.length)}
            onPress={() => router.push('/lists/categories')}
          />
          <Row label="Tags" value={String(snapshot.tags.length)} onPress={() => router.push('/lists/tags')} />
          <Row label="Backups" onPress={() => router.push('/backups')} />
          <Row label="Trash" onPress={() => router.push('/trash')} last />
        </Section>

        {mode === 'local' ? (
          <Section
            title="Server"
            footer="Optional. If you run PairBasket on your own server, connect it to sync this phone’s codes with it and the web app.">
            <View style={styles.status}>
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={[styles.dot, { backgroundColor: colors.green }]} />
                  <Text style={styles.statusText}>On this phone</Text>
                </View>
                <Text style={styles.sub}>Your codes are saved on this phone only.</Text>
              </View>
            </View>
            <Row label="Connect a server" onPress={() => router.push('/connect')} last />
          </Section>
        ) : (
          <Section title="Connection">
            <View style={styles.status}>
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={[styles.dot, { backgroundColor: route ? colors.green : colors.amber }]} />
                  <Text style={styles.statusText}>
                    {!route
                      ? online === false
                        ? 'Can’t reach PairBasket'
                        : 'Not connected'
                      : route.name === 'home'
                        ? 'Connected at home'
                        : 'Connected away from home'}
                  </Text>
                </View>
                <Text style={styles.sub} numberOfLines={3}>
                  {lastSyncError && !syncing ? lastSyncError : `Synced ${when(lastSyncedAt)}`}
                </Text>
              </View>
              <Button
                title={syncing ? 'Syncing' : 'Sync now'}
                busy={syncing}
                disabled={syncing}
                style={styles.syncButton}
                onPress={() => void sync()}
              />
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
              label="API docs"
              onPress={() => void WebBrowser.openBrowserAsync(`${route?.url ?? connection?.serverUrl}/api/docs`)}
              last
            />
          </Section>
        )}

        <Section
          title="Security"
          footer={mode === 'server' ? 'Your key is kept in the phone’s secure storage.' : undefined}>
          <Row label={`Require ${Platform.OS === 'ios' ? 'Face ID' : 'unlock'}`} last>
            <Switch
              trackColor={{ false: colors.switchOff, true: colors.accent }}
              thumbColor="#ffffff"
              value={prefs.requireBiometrics}
              disabled={lockBusy}
              onValueChange={(v) => void toggleLock(v)}
              accessibilityLabel={`Require ${biometricName}`}
            />
          </Row>
        </Section>

        {mode === 'server' ? (
          <Section>
            <Row label="Stop syncing" destructive onPress={confirmDisconnect} last />
          </Section>
        ) : null}
        <AddressSheet
          kind={editing ?? 'away'}
          visible={editing !== null}
          initial={(editing === 'home' ? connection?.serverUrl : connection?.awayUrl) ?? ''}
          onClose={() => setEditing(null)}
          onSave={(url) => setAddress(editing ?? 'away', url)}
        />
        <Section title="About" footer="PairBasket is free and open source, under the Apache License 2.0.">
          <Row label="Version" value={Constants.expoConfig?.version ?? ''} />
          <Row label="Source code" onPress={() => void WebBrowser.openBrowserAsync(SOURCE_URL)} />
          <Row label="Open source licenses" onPress={() => router.push('/licenses')} last />
        </Section>
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: 22, paddingBottom: 48 },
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
    segments: { flex: 1, flexDirection: 'row', gap: 2, padding: 3, borderRadius: 10, backgroundColor: colors.surfaceRaised },
    segment: { flex: 1, minHeight: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    segmentOn: { backgroundColor: colors.accent },
    segmentText: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
    segmentTextOn: { color: '#ffffff' },
  });
