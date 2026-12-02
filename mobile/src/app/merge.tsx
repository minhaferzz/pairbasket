import { MAX_CODES_PER_DEVICE, PROTOCOL_LABELS, type Device } from '@pairbasket/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { HeaderButton, ProtocolBadge, Section } from '@/components/ui';
import { endSelection, idsFromParam } from '@/lib/selection';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

const titleOf = (d: Device) =>
  d.name?.trim() || d.model || d.manufacturer || d.codes[0]?.manualCode || 'Unnamed device';

/** How much a device already has filled in: the best one to keep by default (as on the web). */
const completeness = (d: Device) =>
  [d.name?.trim(), d.areaId, d.categoryId, d.manufacturer, d.model, d.notes, d.stickerImagePath].filter(Boolean)
    .length + d.tags.length;

/**
 * The web app's Merge: for one device saved twice, such as its Matter and HomeKit stickers
 * scanned separately. The kept device gains the others' codes and anything it's missing;
 * the others go to Trash as a backup.
 */
export default function MergeScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { ids: idsParam } = useLocalSearchParams<{ ids: string }>();
  const { snapshot, mergeDevices } = useVault();
  const ids = idsFromParam(idsParam);
  const devices = snapshot.devices.filter((d) => ids.includes(d.id));
  const [keepId, setKeepId] = useState(() => [...devices].sort((a, b) => completeness(b) - completeness(a))[0]?.id);
  const [merging, setMerging] = useState(false);

  const keep = devices.find((d) => d.id === keepId);
  if (devices.length < 2 || !keep) {
    return (
      <View style={styles.missing}>
        <Text style={{ color: colors.textMuted }}>Select at least two devices to merge.</Text>
      </View>
    );
  }

  const others = devices.filter((d) => d.id !== keep.id);
  const codeKeys = new Set(devices.flatMap((d) => d.codes.map((c) => `${c.protocol}:${c.qrPayload ?? c.manualCode}`)));
  const protocols = [...new Set(devices.flatMap((d) => d.codes.map((c) => c.protocol)))];
  const tooMany = codeKeys.size > MAX_CODES_PER_DEVICE;
  const areaName = (id: string | null) => (id ? snapshot.areas.find((a) => a.id === id)?.name : null);

  const merge = async () => {
    setMerging(true);
    try {
      const merged = await mergeDevices(
        keep.id,
        others.map((d) => d.id)
      );
      endSelection();
      router.back();
      Alert.alert(
        `Merged into ${titleOf(merged)}`,
        `The ${others.length === 1 ? 'other device is' : `other ${others.length} are`} in Settings › Trash as a backup.`
      );
    } catch (err) {
      Alert.alert('Couldn’t merge', err instanceof Error ? err.message : 'Try again.');
      setMerging(false);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTitleAlign: 'center',
          title: `Merge ${devices.length} devices`,
          headerStyle: { backgroundColor: colors.surface },
          headerTitleStyle: { color: colors.text },
          headerLeft: () => (
            <HeaderButton onPress={() => router.back()}>
              <Text style={styles.action}>Cancel</Text>
            </HeaderButton>
          ),
          headerRight: () =>
            merging ? (
              <ActivityIndicator color={colors.accentText} />
            ) : (
              <HeaderButton onPress={() => void merge()} disabled={tooMany}>
                <Text style={[styles.action, { fontWeight: '600' }, tooMany && { color: colors.textFaint }]}>
                  Merge
                </Text>
              </HeaderButton>
            ),
        }}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          For one device saved twice, like its Matter and HomeKit stickers scanned separately.
        </Text>
        <Section title="Keep">
          {devices.map((d, i) => {
            const on = d.id === keep.id;
            const detail = [areaName(d.areaId), d.manufacturer, d.model].filter(Boolean).join(' · ');
            return (
              <Pressable
                key={d.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                onPress={() => setKeepId(d.id)}
                style={({ pressed }) => [
                  styles.option,
                  i < devices.length - 1 && styles.divider,
                  pressed && { opacity: 0.7 },
                ]}>
                <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.radioDot} /> : null}</View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.optionTitle} numberOfLines={1}>
                    {titleOf(d)}
                  </Text>
                  <Text style={styles.optionDetail} numberOfLines={1}>
                    {detail || 'No details yet'}
                  </Text>
                </View>
                <View style={styles.badges}>
                  {[...new Set(d.codes.map((c) => c.protocol))].map((p) => (
                    <ProtocolBadge key={p} protocol={p} />
                  ))}
                </View>
              </Pressable>
            );
          })}
        </Section>
        <View style={styles.summary}>
          <Text style={styles.summaryTitle}>
            {titleOf(keep)} will have {codeKeys.size} {codeKeys.size === 1 ? 'code' : 'codes'} (
            {protocols.map((p) => PROTOCOL_LABELS[p]).join(', ')})
          </Text>
          <Text style={styles.summaryText}>
            Details it’s missing come from the {others.length === 1 ? 'other device' : 'others'}, and notes and tags are
            combined. The {others.length === 1 ? 'other device goes' : `other ${others.length} go`} to Trash as a
            backup.
          </Text>
          {tooMany ? (
            <Text style={styles.error}>
              That’s more than {MAX_CODES_PER_DEVICE} codes, the most one device can hold.
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: 18, paddingBottom: 48 },
    action: { color: colors.accentText, fontSize: 17, paddingHorizontal: 4 },
    intro: { color: colors.textMuted, fontSize: 15, lineHeight: 21 },
    option: {
      minHeight: 60,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: colors.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioOn: { borderColor: colors.accent },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
    optionTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
    optionDetail: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
    badges: { flexDirection: 'row', gap: 4 },
    summary: {
      gap: 6,
      padding: 14,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    summaryTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
    summaryText: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
    error: { color: colors.red, fontSize: 14 },
    missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  });
