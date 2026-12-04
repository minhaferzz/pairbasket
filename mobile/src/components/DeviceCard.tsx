import { deviceTitle, getMissingFields, type Device, type Protocol } from '@pairbasket/shared';
import { Check } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { type Colors, fixed, fonts, paperBadges, useStyles, useTheme } from '@/theme';

import { zwavePin, type LabelCode } from './CodeLabel';
import { QrCode } from './QrCode';
import { Chip, ProtocolBadge } from './ui';

/** Stands in for the QR thumbnail when the code has no QR, on the tile's white paper. */
const CODE_ONLY_MARK: Record<Protocol, string> = { matter: 'MT', homekit: 'HK', zwave: 'ZW' };

export interface CardData {
  title: string;
  subtitle: string | null;
  areaName: string | null;
  categoryName: string | null;
  missing: string | null;
  codes: LabelCode[];
}

export function cardFromDevice(d: Device, areaName: string | null, categoryName: string | null): CardData {
  const missing = getMissingFields(d);
  return {
    title: deviceTitle(d),
    subtitle: [d.manufacturer, d.model].filter(Boolean).join(' · ') || null,
    areaName,
    categoryName,
    missing: missing.length && d.status !== 'retired' ? `Missing ${missing.join(' · ')}` : null,
    codes: d.codes,
  };
}

/**
 * The web app's device card: chips, name, maker, a QR thumbnail and the primary code. While
 * devices are being selected (`selected` is set), it shows a check and a tap toggles it.
 */
export function DeviceCard({
  data,
  onPress,
  onLongPress,
  selected,
  style,
}: {
  data: CardData;
  onPress: () => void;
  /** Press and hold: starts selecting with this device. */
  onLongPress?: () => void;
  /** Set only while selecting. */
  selected?: boolean;
  /** For its place in a grid line (sharing the line's width and height). */
  style?: StyleProp<ViewStyle>;
}) {
  const selecting = selected !== undefined;
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const primary = data.codes[0];
  const protocols = [...new Set(data.codes.map((c) => c.protocol))];
  const shown = primary?.protocol === 'zwave' ? `PIN ${zwavePin(primary)}` : primary?.manualCode;
  const mark = primary ? { label: CODE_ONLY_MARK[primary.protocol], colors: paperBadges[primary.protocol] } : null;

  return (
    <Pressable
      accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked: selected } : undefined}
      accessibilityLabel={`${data.title}${data.areaName ? `, ${data.areaName}` : ''}`}
      accessibilityHint={onLongPress && !selecting ? 'Press and hold to select several devices' : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={400}
      android_ripple={{ color: colors.ripple }}
      style={({ pressed }) => [styles.card, selected && styles.cardSelected, pressed && { opacity: 0.85 }, style]}>
      <View style={styles.top}>
        {selecting ? (
          <View style={[styles.check, selected && styles.checkOn]}>
            {selected ? <Check size={15} color={colors.onAccent} strokeWidth={3} /> : null}
          </View>
        ) : null}
        <View style={styles.info}>
          <View style={styles.chips}>
            {data.areaName ? <Chip label={data.areaName} tone="area" /> : null}
            {data.categoryName ? <Chip label={data.categoryName} /> : null}
            {data.missing ? <Chip label={data.missing} tone="warning" /> : null}
          </View>
          <Text style={styles.title} numberOfLines={2}>
            {data.title}
          </Text>
          {data.subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {data.subtitle}
            </Text>
          ) : null}
        </View>
        <View style={styles.thumb}>
          {primary?.qrPayload ? (
            <QrCode value={primary.qrPayload} size={46} />
          ) : mark ? (
            <View style={[styles.mark, { backgroundColor: mark.colors.background }]}>
              <Text style={[styles.markText, { color: mark.colors.text }]}>{mark.label}</Text>
            </View>
          ) : null}
        </View>
      </View>
      {primary ? (
        <View style={styles.codeRow}>
          <Text style={styles.code} numberOfLines={1}>
            {shown}
          </Text>
          <View style={styles.badges}>
            {protocols.map((p) => (
              <ProtocolBadge key={p} protocol={p} />
            ))}
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 18,
      padding: 14,
      gap: 12,
      overflow: 'hidden',
      // A card stretched to a taller neighbour in the grid keeps its code at the bottom, in line
      // with the neighbour's. A card at its own height has no space to share out.
      justifyContent: 'space-between',
    },
    cardSelected: { borderColor: colors.accentBorder, backgroundColor: colors.accentTint },
    check: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: colors.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 2,
    },
    checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
    top: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
    info: { flex: 1, gap: 5, minWidth: 0 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    title: { fontSize: 17, fontWeight: '600', color: colors.text },
    subtitle: { fontSize: 13, color: colors.textMuted },
    thumb: {
      width: 56,
      height: 56,
      backgroundColor: fixed.paper,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    mark: { width: '100%', height: '100%', borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
    markText: { fontSize: 13, fontWeight: '700' },
    codeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    code: { fontFamily: fonts.mono, fontSize: 15, color: colors.text, flexShrink: 1 },
    badges: { flexDirection: 'row', gap: 4 },
  });
