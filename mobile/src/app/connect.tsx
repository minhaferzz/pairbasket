import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';


import { BrandMark } from '@/components/BrandMark';
import { Scanner } from '@/components/Scanner';
import { Button } from '@/components/ui';
import { ApiClientError, NetworkError, normalizeServerUrl, parseConnectionQr, type Connection } from '@/lib/api';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault, type ConnectPlan } from '@/vault';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What merging the phone's vault with the server's will do, in a few sentences. */
function describePlan(plan: ConnectPlan): string[] {
  const merge = plan.merge!;
  const lines = [];
  if (merge.added) lines.push(`${plural(merge.added, 'device')} from this phone will be added to your server.`);
  if (merge.combined) {
    lines.push(
      `${plural(merge.combined, 'device')} ${merge.combined === 1 ? 'is' : 'are'} already on your server (the same code) and will be combined into one, keeping both sides’ details.`,
    );
  }
  if (merge.refused) {
    lines.push(`${plural(merge.refused, 'device')} can’t go to the server and will stay only on this phone.`);
  }
  if (plan.serverDevices) {
    lines.push(`Your server’s ${plural(plan.serverDevices, 'device')} will be added to this phone.`);
  }
  lines.push('Areas, categories and tags with the same name become one. From then on, changes on either side sync.');
  return lines;
}

function explain(err: unknown): string {
  if (err instanceof ApiClientError && err.status === 401) {
    return 'PairBasket didn’t accept that key. In the web app, Settings › Mobile app & API › Rotate key shows a fresh QR.';
  }
  if (err instanceof NetworkError) {
    return Platform.OS === 'ios'
      ? 'Couldn’t reach PairBasket. Check the phone is on your home Wi-Fi, and that PairBasket is allowed under Settings › Privacy & Security › Local Network.'
      : 'Couldn’t reach PairBasket. Check the phone is on your home Wi-Fi and the address is right.';
  }
  return err instanceof Error ? err.message : 'Couldn’t connect.';
}

/** Optional: link this phone to a PairBasket server, by the web app's QR or by typing. */
export default function ConnectScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { prepareConnect, connect, snapshot } = useVault();
  // Devices saved on this phone before connecting: they're merged with the server's.
  const onPhone = snapshot.devices.length;
  const [mode, setMode] = useState<'intro' | 'scan' | 'manual' | 'review'>('intro');
  const [plan, setPlan] = useState<ConnectPlan | null>(null);
  const [server, setServer] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Connects from a plan: sends the phone's vault (if any), syncs, and closes. */
  const finish = async (next: ConnectPlan) => {
    setBusy(true);
    setError(null);
    try {
      await connect(next);
      router.back();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  /** Checks the server; with devices on this phone, shows what merging would do first. */
  const attempt = async (c: Connection) => {
    setBusy(true);
    setError(null);
    try {
      const next = await prepareConnect(c);
      if (!next.merge) {
        await connect(next);
        router.back();
        return;
      }
      setPlan(next);
      setMode('review');
    } catch (err) {
      setError(explain(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'scan') {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
        <Scanner
          hint="Scan the QR in Settings › Mobile app & API"
          paused={busy}
          onCode={async (data) => {
            const c = parseConnectionQr(data);
            if (!c) {
              setError('That isn’t the connection QR. In the web app, open Settings › Mobile app & API.');
              return;
            }
            await attempt(c).catch(() => undefined);
          }}
          overlay={
            <View style={styles.sheet}>
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button title="Back" onPress={() => setMode('intro')} />
            </View>
          }
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.hero}>
            <View style={styles.icon}>
              <BrandMark size={48} color="#ffffff" />
            </View>
            <Text style={styles.title} accessibilityRole="header">
              Connect a server
            </Text>
            <Text style={styles.lead}>
              If you run PairBasket on your own server, link this phone to it to use the same vault as the web app. The
              codes stay with you, even offline.
            </Text>
          </View>

          {mode === 'review' && plan ? (
            <View style={{ gap: 12 }}>
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Merge this phone with your server</Text>
                {describePlan(plan).map((line) => (
                  <Text key={line} style={styles.cardText}>
                    {line}
                  </Text>
                ))}
              </View>
              <Button title="Connect and merge" tone="primary" busy={busy} onPress={() => void finish(plan)} />
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => {
                  setPlan(null);
                  setMode('intro');
                }}
                style={{ alignSelf: 'center', padding: 8 }}>
                <Text style={{ color: colors.accentText, fontSize: 16 }}>Cancel</Text>
              </Pressable>
            </View>
          ) : mode === 'intro' ? (
            <View style={{ gap: 12 }}>
              <Button title="Scan connection QR" tone="primary" onPress={() => setMode('scan')} />
              <Button title="Enter address and key" onPress={() => setMode('manual')} />
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Where’s the QR?</Text>
                <Text style={styles.cardText}>
                  Open PairBasket in a browser, then Settings › Mobile app & API.
                </Text>
              </View>
              {onPhone > 0 ? (
                <Text style={styles.note}>
                  The {onPhone === 1 ? 'device' : `${onPhone} devices`} on this phone will be merged with your server’s.
                  You’ll see what that does before anything is sent.
                </Text>
              ) : null}
              {Platform.OS === 'ios' ? (
                <Text style={styles.note}>
                  Your iPhone will ask to find devices on your local network. Allow it so the app can reach your server.
                </Text>
              ) : null}
              <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ alignSelf: 'center', padding: 8 }}>
                <Text style={{ color: colors.accentText, fontSize: 16 }}>Not now</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              <TextInput
                value={server}
                onChangeText={setServer}
                placeholder="192.168.1.20:8484"
                placeholderTextColor={colors.textFaint}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                textContentType="URL"
                autoComplete="off"
                style={styles.input}
                accessibilityLabel="Server address"
              />
              <TextInput
                // Empty while connecting: iOS offers to save a hidden field's text as a password
                // when the screen closes with text still in it. A failed attempt shows it again.
                value={busy ? '' : key}
                onChangeText={setKey}
                editable={!busy}
                placeholder="API key"
                placeholderTextColor={colors.textFaint}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                textContentType="none"
                autoComplete="off"
                importantForAutofill="no"
                style={styles.input}
                accessibilityLabel="API key"
              />
              <Button
                title="Connect"
                tone="primary"
                busy={busy}
                disabled={!server.trim() || !key.trim()}
                onPress={() => {
                  let serverUrl: string;
                  try {
                    serverUrl = normalizeServerUrl(server);
                  } catch {
                    setError('That address doesn’t look right. Try something like 192.168.1.20:8484.');
                    return;
                  }
                  void attempt({ serverUrl, apiKey: key.trim() }).catch(() => undefined);
                }}
              />
              <Pressable accessibilityRole="button" onPress={() => setMode('intro')} style={{ alignSelf: 'center', padding: 8 }}>
                <Text style={{ color: colors.accentText, fontSize: 16 }}>Back</Text>
              </Pressable>
            </View>
          )}
          {error && mode !== 'intro' ? <Text style={styles.error}>{error}</Text> : null}
          <Text style={styles.footer}>Nothing is sent anywhere but your own server.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
  content: { padding: 24, paddingTop: 48, gap: 28, flexGrow: 1 },
  hero: { alignItems: 'center', gap: 14 },
  icon: { width: 72, height: 72, borderRadius: 18, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.text, fontSize: 28, fontWeight: '700', textAlign: 'center' },
  lead: { color: colors.textMuted, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 16, gap: 6 },
  cardTitle: { color: colors.textSoft, fontSize: 14, fontWeight: '600' },
  cardText: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  note: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  input: {
    minHeight: 50,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    color: colors.text,
    fontSize: 16,
  },
  error: { color: colors.amber, fontSize: 14, lineHeight: 20 },
  footer: { color: colors.textFaint, fontSize: 13, textAlign: 'center', marginTop: 'auto' },
  sheet: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 24,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 22,
    padding: 12,
    gap: 10,
  },
});
