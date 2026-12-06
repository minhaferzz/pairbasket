import { ApiClientError } from '@pairbasket/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CircleAlert, Combine, Download, Server, Upload } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FormScroll } from '@/components/FormScroll';
import { BrandMark } from '@/components/BrandMark';
import { readable } from '@/components/Layout';
import { Scanner } from '@/components/Scanner';
import { Button } from '@/components/ui';
import { NetworkError, normalizeServerUrl, parseConnectionLink, parseConnectionQr, type Connection } from '@/lib/api';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useSyncStatus, useVault, type ConnectPlan } from '@/vault';
import { here } from '@/lib/hardware';

type ReviewTone = 'accent' | 'amber';

/** "device goes" or "devices go": each line names what it counts, agreeing with the number. */
const devices = (n: number, one: string, many: string) => `${n === 1 ? 'device' : 'devices'} ${n === 1 ? one : many}`;

/** One line of the merge review: what happens to how many devices. Lines with none are left out. */
function reviewRows(
  plan: ConnectPlan
): { key: string; Icon: typeof Upload; count: number; label: string; tone: ReviewTone }[] {
  const merge = plan.merge!;
  // The server's devices, less the ones this phone already has (or is combining into).
  const toPhone = Math.max(0, plan.serverDevices - merge.combined);
  return [
    {
      key: 'added',
      Icon: Upload,
      count: merge.added,
      label: devices(merge.added, 'goes to your server', 'go to your server'),
      tone: 'accent' as const,
    },
    {
      key: 'combined',
      Icon: Combine,
      count: merge.combined,
      label: devices(merge.combined, 'already on both, kept as one', 'already on both, kept as one'),
      tone: 'accent' as const,
    },
    {
      key: 'server',
      Icon: Download,
      count: toPhone,
      label: devices(toPhone, `comes to this ${here()}`, `come to this ${here()}`),
      tone: 'accent' as const,
    },
    {
      key: 'refused',
      Icon: CircleAlert,
      count: merge.refused,
      label: devices(merge.refused, `stays on this ${here()} only`, `stay on this ${here()} only`),
      tone: 'amber' as const,
    },
  ].filter((row) => row.count > 0);
}

function explain(err: unknown): string {
  if (err instanceof ApiClientError && err.code === 'PAIRING_EXPIRED') {
    return 'That QR has expired or was already used. In the web app, Settings › Mobile app › Connect the app shows a new one.';
  }
  if (err instanceof ApiClientError && err.status === 401) {
    return 'PairBasket didn’t accept that key. In the web app, Settings › Mobile app › Connect the app shows a new QR.';
  }
  if (err instanceof NetworkError) {
    return Platform.OS === 'ios'
      ? `Couldn’t reach PairBasket. Check the ${here()} is on your home Wi-Fi, and that PairBasket is allowed under Settings › Privacy & Security › Local Network.`
      : `Couldn’t reach PairBasket. Check the ${here()} is on your home Wi-Fi and the address is right.`;
  }
  return err instanceof Error ? err.message : 'Couldn’t connect.';
}

/** The address as the review and the link check show it: without http(s)://. */
const shownAddress = (url: string) => url.replace(/^https?:\/\//i, '');

/** Optional: link this phone to a PairBasket server, by the web app's QR or by typing. */
export default function ConnectScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  // Back to where the app was. A connection link that started the app opens this screen with
  // nothing behind it, and back would do nothing: go to the devices instead.
  const close = () => (router.canGoBack() ? router.back() : router.replace('/devices'));
  const { prepareConnect, connect, cancelConnect, snapshot, connection: current } = useVault();
  const { revoked } = useSyncStatus();
  // A phone disconnected in the web app can connect again; one that's connected can't.
  const connection = revoked ? null : current;
  // Devices saved on this phone before connecting: they're merged with the server's.
  const onPhone = snapshot.devices.length;
  // Opened from a pairbasket://connect link (the web app's Connect the app, on this phone or tablet).
  const params = useLocalSearchParams<{ server?: string; code?: string }>();
  const fromLink = params.server !== undefined || params.code !== undefined;
  const linked = useMemo(
    () => parseConnectionLink({ server: params.server, code: params.code }),
    [params.server, params.code]
  );
  const [mode, setMode] = useState<'intro' | 'link' | 'scan' | 'manual' | 'review'>(fromLink ? 'link' : 'intro');
  // A link that arrives while this screen is already open.
  const linkKey = fromLink ? `${params.server}|${params.code}` : null;
  const [seenLink, setSeenLink] = useState(linkKey);
  if (linkKey !== seenLink) {
    setSeenLink(linkKey);
    if (linkKey) setMode('link');
  }
  const [plan, setPlan] = useState<ConnectPlan | null>(null);
  // A plan not yet acted on holds a key made for this phone: revoke it if the screen closes.
  const pending = useRef<ConnectPlan | null>(null);
  useEffect(
    () => () => {
      if (pending.current) void cancelConnect(pending.current);
    },
    [cancelConnect]
  );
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
      pending.current = null;
      close();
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
      if (pending.current) {
        void cancelConnect(pending.current);
        pending.current = null;
      }
      const next = await prepareConnect(c);
      pending.current = next;
      if (!next.merge) {
        await connect(next);
        pending.current = null;
        close();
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
          hint="Scan the QR from Connect the app in the web app’s Settings"
          paused={busy}
          onCode={async (data) => {
            const c = parseConnectionQr(data);
            if (!c) {
              setError('That isn’t the connection QR. In the web app, open Settings › Mobile app › Connect the app.');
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
      <FormScroll contentContainerStyle={[styles.content, readable]}>
        <View style={styles.hero}>
          <View style={styles.icon}>
            <BrandMark size={48} color="#ffffff" />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            {mode === 'review'
              ? 'Ready to merge'
              : mode === 'link'
                ? connection
                  ? 'Already connected'
                  : 'Connect to this server?'
                : revoked
                  ? 'Connect again'
                  : 'Connect a server'}
          </Text>
          {mode === 'review' || mode === 'link' ? null : revoked ? (
            <Text style={styles.lead}>
              This {here()} was disconnected in the web app. Scan a new QR to connect it again; changes made on this{' '}
              {here()}
              since then are kept and sync.
            </Text>
          ) : (
            <Text style={styles.lead}>
              If you run PairBasket on your own server, link this {here()} to it to use the same vault as the web app.
              The codes stay with you, even offline.
            </Text>
          )}
        </View>

        {mode === 'link' ? (
          <View style={{ gap: 12 }}>
            {connection ? (
              <View style={styles.card}>
                <Text style={styles.cardText}>
                  This {here()} already syncs with {shownAddress(connection.serverUrl)}. To use another server, choose
                  Stop syncing in Settings first.
                </Text>
              </View>
            ) : linked ? (
              <>
                <View
                  style={[styles.card, styles.serverRow]}
                  accessible
                  accessibilityLabel={`Server ${shownAddress(linked.serverUrl)}`}>
                  <View style={styles.reviewIcon}>
                    <Server size={18} color={colors.accentText} />
                  </View>
                  <Text style={styles.serverText} selectable>
                    {shownAddress(linked.serverUrl)}
                  </Text>
                </View>
                <Text style={styles.note}>
                  A web page opened this link. Continue only if it was your own PairBasket, at this address.
                </Text>
                <Button
                  title="Continue"
                  tone="primary"
                  busy={busy}
                  onPress={() => void attempt(linked).catch(() => undefined)}
                />
              </>
            ) : (
              <View style={styles.card}>
                <Text style={styles.cardText}>
                  That link isn’t a PairBasket connection link. In the web app, open Settings › Mobile app › Connect the
                  app for a new one.
                </Text>
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={close}
              style={{ alignSelf: 'center', padding: 8 }}>
              <Text style={{ color: colors.accentText, fontSize: 16 }}>Not now</Text>
            </Pressable>
          </View>
        ) : mode === 'review' && plan ? (
          <View style={{ gap: 12 }}>
            <Text style={styles.reviewServer}>with {shownAddress(plan.connection.serverUrl)}</Text>
            <View style={[styles.card, styles.review]}>
              {reviewRows(plan).map(({ key, Icon, count, label, tone }) => (
                <View key={key} style={styles.reviewRow} accessible accessibilityLabel={`${count} ${label}`}>
                  <View style={[styles.reviewIcon, tone === 'amber' && { backgroundColor: colors.amberTint }]}>
                    <Icon size={18} color={tone === 'amber' ? colors.amber : colors.accentText} />
                  </View>
                  <Text style={styles.reviewCount}>{count}</Text>
                  <Text style={styles.reviewLabel}>{label}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.reviewNote}>
              Matching areas and tags become one. After that, everything stays in sync.
            </Text>
            <Button title="Connect and merge" tone="primary" busy={busy} onPress={() => void finish(plan)} />
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                if (pending.current) void cancelConnect(pending.current);
                pending.current = null;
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
                Open PairBasket in a browser, then Settings › Mobile app › Connect the app.
              </Text>
            </View>
            {onPhone > 0 && !revoked ? (
              <Text style={styles.note}>
                The {onPhone === 1 ? 'device' : `${onPhone} devices`} on this {here()} will be merged with your
                server’s. You’ll see what that does before anything is sent.
              </Text>
            ) : null}
            {Platform.OS === 'ios' ? (
              <Text style={styles.note}>
                Your {here()} will ask to find devices on your local network. Allow it so the app can reach your server.
              </Text>
            ) : null}
            <Pressable accessibilityRole="button" onPress={close} style={{ alignSelf: 'center', padding: 8 }}>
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
            <Pressable
              accessibilityRole="button"
              onPress={() => setMode('intro')}
              style={{ alignSelf: 'center', padding: 8 }}>
              <Text style={{ color: colors.accentText, fontSize: 16 }}>Back</Text>
            </Pressable>
          </View>
        )}
        {error && mode !== 'intro' ? <Text style={styles.error}>{error}</Text> : null}
        <Text style={styles.footer}>Nothing is sent anywhere but your own server.</Text>
      </FormScroll>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 24, paddingTop: 48, gap: 28, flexGrow: 1 },
    hero: { alignItems: 'center', gap: 14 },
    icon: {
      width: 72,
      height: 72,
      borderRadius: 18,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: { color: colors.text, fontSize: 28, fontWeight: '700', textAlign: 'center' },
    lead: { color: colors.textMuted, fontSize: 15, lineHeight: 22, textAlign: 'center' },
    card: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 16,
      padding: 16,
      gap: 6,
    },
    cardTitle: { color: colors.textSoft, fontSize: 14, fontWeight: '600' },
    cardText: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
    review: { gap: 14, paddingVertical: 18 },
    reviewRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    reviewIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.accentTint,
      alignItems: 'center',
      justifyContent: 'center',
    },
    reviewCount: { color: colors.text, fontSize: 22, fontWeight: '700', minWidth: 32, fontVariant: ['tabular-nums'] },
    reviewLabel: { flex: 1, color: colors.textSoft, fontSize: 15, lineHeight: 20 },
    reviewServer: { color: colors.textMuted, fontSize: 15, textAlign: 'center', marginTop: -16 },
    serverRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    serverText: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '600' },
    reviewNote: { color: colors.textMuted, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingHorizontal: 8 },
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
