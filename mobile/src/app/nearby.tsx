import { deviceTitle, type MatterNearbyMatch } from '@pairbasket/shared';
import { Stack, useRouter } from 'expo-router';
import { Bluetooth, ChevronRight } from 'lucide-react-native';
import { ActivityIndicator, FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { readable } from '@/components/Layout';
import { Button, Chip } from '@/components/ui';
import { here } from '@/lib/hardware';
import { nearbyRows, nearbyVerdict, nearness, type NearbyRow } from '@/lib/nearby';
import { useNearbyMatter, type ListenState } from '@/lib/useNearbyMatter';
import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

const NEARNESS = { close: 'Very close', near: 'Nearby', far: 'Farther away' } as const;

/**
 * Find this device: which saved code belongs to the Matter device in pairing mode nearby, from
 * what it advertises over Bluetooth. For a device whose sticker is gone, among several alike.
 */
export default function NearbyScreen() {
  const { colors, scheme } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { snapshot } = useVault();
  const { state, sightings, listen } = useNearbyMatter();
  const rows = nearbyRows(sightings, snapshot.devices);
  const areaName = (id: string | null) => snapshot.areas.find((a) => a.id === id)?.name ?? null;
  const open = (id: string) => router.push({ pathname: '/devices/[id]', params: { id } });

  const header = (
    <View style={styles.intro}>
      <Text style={styles.introText}>
        Put the device in pairing mode (usually by resetting it) and hold your {here()} near it. Its saved code shows
        here.
      </Text>
      <StatusLine state={state} heard={rows.length} onListen={() => void listen()} />
    </View>
  );

  const match = (m: MatterNearbyMatch, last: boolean) => (
    <Pressable
      key={m.device.id}
      accessibilityRole="button"
      accessibilityHint="Opens the device with its code"
      onPress={() => open(m.device.id)}
      style={({ pressed }) => [
        styles.match,
        !last && styles.divider,
        pressed && { backgroundColor: colors.menuPressed },
      ]}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.title} numberOfLines={2}>
          {deviceTitle(m.device)}
        </Text>
        <Text style={styles.code} selectable>
          {m.device.codes.find((c) => c.id === m.codeId)?.manualCode}
        </Text>
        {areaName(m.device.areaId) ? (
          <View style={styles.chips}>
            <Chip label={areaName(m.device.areaId)!} tone="area" />
          </View>
        ) : null}
      </View>
      <ChevronRight size={18} color={colors.textFaint} />
    </Pressable>
  );

  const card = ({ item }: { item: NearbyRow }) => {
    const { sighting } = item;
    const verdict = nearbyVerdict(item.matches);
    const where = NEARNESS[nearness(sighting.rssi)];
    return (
      <View style={styles.card}>
        <View style={styles.cardTop}>
          <Text style={styles.kicker}>
            {verdict.kind === 'found'
              ? 'Found'
              : verdict.kind === 'none'
                ? 'Not in PairBasket'
                : `One of these ${verdict.matches.length}`}
          </Text>
          <Text style={styles.where}>{where}</Text>
        </View>
        {verdict.kind === 'found' ? (
          <View style={styles.matches}>{match(verdict.match, true)}</View>
        ) : verdict.kind !== 'none' ? (
          <>
            <View style={styles.matches}>
              {verdict.matches.map((m, i) => match(m, i === verdict.matches.length - 1))}
            </View>
            <Text style={styles.note}>
              {verdict.kind === 'same'
                ? 'These devices all say the same thing over Bluetooth, so only trying a code tells which. To be sure, put one device in pairing mode at a time.'
                : 'These were saved by typing the 11-digit code, which only narrows it down. Scan a sticker to save the full code.'}
            </Text>
          </>
        ) : (
          <View style={{ gap: 10 }}>
            <Text style={styles.stranger}>
              {sighting.localName ?? 'A Matter device'}
              {sighting.advertisement.vendorId
                ? ` · vendor ${sighting.advertisement.vendorId}, product ${sighting.advertisement.productId}`
                : ''}
            </Text>
            <Text style={styles.note}>No saved code fits it. If it has a sticker, scan it to save it.</Text>
            <Button title="Scan a sticker" onPress={() => router.navigate('/scan')} />
          </View>
        )}
      </View>
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Find this device',
          headerTintColor: colors.accentText,
          headerTitleStyle: { color: colors.text },
          headerStyle: { backgroundColor: colors.background },
          headerShadowVisible: false,
          headerUserInterfaceStyle: scheme,
        }}
      />
      <FlatList
        data={rows}
        keyExtractor={(r) => r.sighting.id}
        contentContainerStyle={[styles.content, readable]}
        ListHeaderComponent={header}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        renderItem={card}
      />
    </>
  );
}

/** Whether it's listening, and what to do when it can't. */
function StatusLine({ state, heard, onListen }: { state: ListenState; heard: number; onListen: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  if (state === 'starting' || state === 'listening') {
    return (
      <View style={styles.status} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={colors.textMuted} />
        <Text style={styles.statusText}>
          {state === 'starting'
            ? 'Starting Bluetooth…'
            : heard
              ? 'Listening for more…'
              : 'Listening for a device in pairing mode…'}
        </Text>
      </View>
    );
  }
  const [text, action] =
    state === 'stopped'
      ? [heard ? 'Stopped listening.' : 'Nothing heard. Reset the device, then listen again.', 'Listen again']
      : state === 'off'
        ? ['Bluetooth is off. Turn it on, then try again.', 'Try again']
        : state === 'denied'
          ? ['PairBasket needs permission to listen for devices nearby.', 'Try again']
          : state === 'unauthorized'
            ? ['PairBasket isn’t allowed to use Bluetooth. Allow it in Settings.', 'Open Settings']
            : state === 'unsupported'
              ? [`This ${here()} can’t listen for Bluetooth devices.`, null]
              : [`Couldn’t listen: ${state.error}`, 'Try again'];
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.status} accessibilityLiveRegion="polite">
        <Bluetooth size={18} color={state === 'stopped' ? colors.textMuted : colors.amber} />
        <Text style={[styles.statusText, state !== 'stopped' && { color: colors.amber }]}>{text}</Text>
      </View>
      {action ? (
        <Button
          title={action}
          tone="primary"
          onPress={() => (state === 'unauthorized' ? void Linking.openSettings() : onListen())}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, paddingBottom: 40 },
    intro: { gap: 14, marginBottom: 14 },
    introText: { color: colors.textMuted, fontSize: 15, lineHeight: 21 },
    status: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    statusText: { flex: 1, color: colors.textMuted, fontSize: 15, lineHeight: 20 },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      gap: 10,
    },
    cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    kicker: { color: colors.textMuted, fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5 },
    where: { color: colors.textMuted, fontSize: 13 },
    matches: { borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
    match: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
    divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    title: { color: colors.text, fontSize: 17, fontWeight: '600' },
    code: { color: colors.text, fontSize: 20, fontWeight: '600', fontFamily: fonts.mono },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    stranger: { color: colors.text, fontSize: 16, fontWeight: '600' },
    note: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  });
