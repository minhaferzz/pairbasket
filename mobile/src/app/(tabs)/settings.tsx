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
    connection,
    route,
    online,
    snapshot,
    queue,
    syncing,
    sync,
    disconnect,
    setAddress,
    lastSyncError,
    getServerSettings,
    updateServerSettings,
  } = useVault();
  // Server-wide settings (the same switches as the web app's Settings › General); null until read.
  const [lookup, setLookup] = useState<boolean | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      getServerSettings()
        .then((s) => live && setLookup(s.dclLookupEnabled))
        .catch(() => undefined);
      return () => {
        live = false;
      };
    }, [getServerSettings]),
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
  const waiting = queue.filter((q) => q.state === 'waiting').length;

  const toggleLock = async (on: boolean) => {
    setLockBusy(true);
    const ok = await setRequireBiometrics(on);
    setLockBusy(false);
    if (!ok && on)
      Alert.alert('Couldn’t turn on the lock', `Set up ${biometricName} or a passcode on this phone first.`);
  };

  const confirmDisconnect = () =>
    Alert.alert(
      'Disconnect this phone?',
      waiting
        ? `The key, the offline copy and ${waiting} device${waiting === 1 ? '' : 's'} waiting to sync will be removed from this phone.`
        : 'The key and the offline copy will be removed from this phone. Nothing on the server is affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Disconnect', style: 'destructive', onPress: () => void disconnect() },
      ],
    );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          Settings
        </Text>

        <Section
          title="Connection"
          footer="Home is tried first, then away (such as Tailscale). Codes open without the server, and devices saved offline sync on their own.">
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
              <Text style={styles.sub} numberOfLines={2}>
                {!route && lastSyncError && online !== false ? lastSyncError : `Synced ${when(snapshot.syncedAt)}`}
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
            last={!waiting}
          />
          {waiting ? <Row label="Waiting to sync" value={String(waiting)} last /> : null}
        </Section>

        <Section title="General" footer="The lookup applies to everyone using this PairBasket, on the web too.">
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
              value={!!lookup}
              disabled={lookup === null || lookupBusy || online === false}
              onValueChange={(v) => void toggleLookup(v)}
              accessibilityLabel="Look up maker and model"
              accessibilityHint="For new Matter devices, from the CSA’s public product list"
            />
          </Row>
        </Section>

        <Section>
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

        {route ? (
          <Section footer="Every route, to try out or build on. The OpenAPI spec is at /api/v1/openapi.json.">
            <Row
              label="API docs"
              value={`${route.url.replace(/^https?:\/\//, '')}/api/docs`}
              onPress={() => void WebBrowser.openBrowserAsync(`${route.url}/api/docs`)}
              last
            />
          </Section>
        ) : null}

        <Section title="Security" footer="Your key is kept in the phone’s secure storage.">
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

        <Section>
          <Row label="Disconnect this phone" destructive onPress={confirmDisconnect} last />
        </Section>
        <AddressSheet
          kind={editing ?? 'away'}
          visible={editing !== null}
          initial={(editing === 'home' ? connection?.serverUrl : connection?.awayUrl) ?? ''}
          onClose={() => setEditing(null)}
          onSave={(url) => setAddress(editing ?? 'away', url)}
        />
        <Text style={styles.version}>PairBasket {Constants.expoConfig?.version ?? ''}</Text>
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
    version: { color: colors.textFaint, fontSize: 12, textAlign: 'center' },
  });
