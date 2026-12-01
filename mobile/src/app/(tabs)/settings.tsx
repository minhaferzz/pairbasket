import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AddressSheet } from '@/components/AddressSheet';
import { useLock } from '@/components/AppLock';
import { Button, Row, Section } from '@/components/ui';
import { type Colors, useStyles, useTheme } from '@/theme';
import type { ThemePreference } from '@/lib/storage';
import { useVault } from '@/vault';

function when(iso: string | null): string {
  if (!iso) return 'Not yet';
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? `Today at ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function SettingsScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { connection, route, online, snapshot, queue, syncing, sync, disconnect, setAddress, lastSyncError } =
    useVault();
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

        <Section title="Server">
          <View style={styles.status}>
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
            {route ? (
              <Text style={styles.url} selectable>
                {route.url}
              </Text>
            ) : lastSyncError && online !== false ? (
              <Text style={styles.url}>{lastSyncError}</Text>
            ) : null}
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
          <Row label="Devices" value={String(snapshot.devices.length)} />
          <Row label="Waiting to sync" value={String(waiting)} last />
        </Section>

        <Text style={styles.footnote}>
          The app tries the home address first, then the away address (such as Tailscale). Either one has to prove it
          holds your key before the key is sent, so it never goes to another device at the same address.
        </Text>

        <Section footer="Deleted devices wait in Trash, with their photos, before they’re removed for good.">
          <Row label="Trash" onPress={() => router.push('/trash')} last />
        </Section>

        <Section
          title="Security"
          footer="The API key is kept in this phone’s secure storage (Keychain on iPhone, Keystore on Android).">
          <Row label={`Require ${Platform.OS === 'ios' ? 'Face ID' : 'unlock'}`} last>
            <Switch
              value={prefs.requireBiometrics}
              disabled={lockBusy}
              onValueChange={(v) => void toggleLock(v)}
              accessibilityLabel={`Require ${biometricName}`}
            />
          </Row>
        </Section>

        <Section title="Appearance">
          <View style={styles.segments} accessibilityRole="radiogroup">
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
        </Section>

        <Section
          title="Offline copy"
          footer="Codes and labels open without your server. New devices saved offline wait here and sync on their own. Sticker photos aren’t kept on the phone.">
          <Row label="Last synced" value={when(snapshot.syncedAt)} />
          <View style={{ padding: 12 }}>
            <Button title={syncing ? 'Syncing…' : 'Sync now'} busy={syncing} onPress={() => void sync()} />
          </View>
        </Section>

        <Button title="Disconnect this phone" tone="destructive" onPress={confirmDisconnect} />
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
    content: { padding: 16, gap: 20, paddingBottom: 48 },
    title: { fontSize: 34, fontWeight: '700', color: colors.text },
    status: { padding: 14, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    dot: { width: 8, height: 8, borderRadius: 4 },
    statusText: { color: colors.text, fontSize: 16, fontWeight: '600' },
    url: { color: colors.textMuted, fontSize: 14 },
    footnote: { color: colors.textMuted, fontSize: 13, lineHeight: 18, marginTop: -12, marginHorizontal: 12 },
    segments: {
      flexDirection: 'row',
      gap: 4,
      padding: 4,
      margin: 10,
      borderRadius: 10,
      backgroundColor: colors.surfaceRaised,
    },
    segment: { flex: 1, minHeight: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    segmentOn: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong },
    segmentText: { color: colors.textMuted, fontSize: 15, fontWeight: '600' },
    segmentTextOn: { color: colors.text },
    version: { color: colors.textFaint, fontSize: 12, textAlign: 'center' },
  });
