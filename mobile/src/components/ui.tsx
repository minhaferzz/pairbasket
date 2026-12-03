import { PROTOCOL_LABELS, type Protocol } from '@pairbasket/shared';
import { ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { BADGE_LABELS, type Colors, fonts, useStyles, useTheme } from '@/theme';

/** Area chip (green) or category chip (outlined), as on the web app's cards. */
export function Chip({ label, tone = 'outline' }: { label: string; tone?: 'area' | 'outline' | 'warning' | 'tag' }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const style =
    tone === 'area'
      ? styles.chipArea
      : tone === 'warning'
        ? styles.chipWarning
        : tone === 'tag'
          ? styles.chipTag
          : styles.chipOutline;
  const text = tone === 'area' ? colors.accentText : tone === 'warning' ? colors.amber : colors.textSoft;
  return (
    <View style={[styles.chip, style]}>
      <Text
        style={[styles.chipText, { color: text }, (tone === 'area' || tone === 'warning') && { fontWeight: '600' }]}>
        {label}
      </Text>
    </View>
  );
}

/** The protocol as a pill beside the area and category chips, in the badge colors. */
export function ProtocolChip({ protocol }: { protocol: Protocol }) {
  const styles = useStyles(makeStyles);
  const p = useTheme().badges[protocol];
  return (
    <View style={[styles.chip, { backgroundColor: p.background, borderColor: p.background }]}>
      <Text style={[styles.chipText, { color: p.text, fontWeight: '600' }]}>{PROTOCOL_LABELS[protocol]}</Text>
    </View>
  );
}

/**
 * A button in the navigation header with a full 44 pt touch target. hitSlop can't reach
 * outside the header's bounds on Android, so the padding is real rather than a slop.
 */
export function HeaderButton({
  onPress,
  children,
  disabled,
  accessibilityLabel,
}: {
  onPress: () => void;
  children: ReactNode;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={disabled ? { disabled } : undefined}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.headerButton, pressed && { opacity: 0.5 }]}>
      {children}
    </Pressable>
  );
}

export function ProtocolBadge({ protocol }: { protocol: Protocol }) {
  const styles = useStyles(makeStyles);
  const p = useTheme().badges[protocol];
  return (
    <View style={[styles.protocol, { backgroundColor: p.background }]}>
      <Text style={[styles.protocolText, { color: p.text }]}>{BADGE_LABELS[protocol]}</Text>
    </View>
  );
}

type ButtonTone = 'primary' | 'secondary' | 'destructive' | 'plain';

export function Button({
  title,
  tone = 'secondary',
  icon,
  busy,
  style,
  ...rest
}: PressableProps & {
  title: string;
  tone?: ButtonTone;
  icon?: ReactNode;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const tones: Record<ButtonTone, { bg: string; border: string; text: string }> = {
    primary: { bg: colors.accent, border: colors.accent, text: colors.onAccent },
    secondary: {
      bg: colors.surfaceRaised,
      border: colors.borderStrong,
      text: colors.text,
    },
    destructive: {
      bg: colors.redTint,
      border: 'transparent',
      text: colors.red,
    },
    plain: { bg: 'transparent', border: 'transparent', text: colors.accentText },
  };
  const t = tones[tone];
  return (
    <Pressable
      accessibilityRole="button"
      android_ripple={{ color: colors.ripple }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: t.bg, borderColor: t.border },
        pressed && Platform.OS === 'ios' && { opacity: 0.7 },
        rest.disabled && { opacity: 0.4 },
        style,
      ]}
      {...rest}
      // While it's working it can't be pressed again (a second tap would send the request
      // twice); the spinner shows why, so it isn't dimmed as well.
      disabled={rest.disabled || busy}
      accessibilityState={{ ...rest.accessibilityState, disabled: !!(rest.disabled || busy), busy: !!busy }}>
      {busy ? <ActivityIndicator color={t.text} /> : icon}
      <Text style={[styles.buttonText, { color: t.text }]}>{title}</Text>
    </Pressable>
  );
}

/** A grouped list section, iOS Settings style. */
export function Section({ title, footer, children }: { title?: string; footer?: string; children: ReactNode }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={{ gap: 6 }}>
      {title ? <Text style={styles.sectionTitle}>{title}</Text> : null}
      <View style={styles.section}>{children}</View>
      {footer ? <Text style={styles.sectionFooter}>{footer}</Text> : null}
    </View>
  );
}

export function Row({
  label,
  value,
  last,
  onPress,
  children,
  destructive,
}: {
  label: string;
  value?: string | null;
  last?: boolean;
  onPress?: () => void;
  children?: ReactNode;
  destructive?: boolean;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  // A row that opens another screen ends in a chevron, as in the phone's own Settings.
  const content = (
    <>
      <Text style={[styles.rowLabel, destructive && { color: colors.red }]}>{label}</Text>
      {children ??
        (value ? (
          <Text style={styles.rowValue} numberOfLines={1}>
            {value}
          </Text>
        ) : null)}
      {onPress && !children && !destructive ? <ChevronRight size={18} color={colors.textFaint} /> : null}
    </>
  );
  const style = [styles.row, !last && styles.rowDivider];
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [style, pressed && { backgroundColor: colors.menuPressed }]}>
      {content}
    </Pressable>
  ) : (
    <View style={style}>{content}</View>
  );
}

export const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
    chipArea: { backgroundColor: colors.accentTint },
    chipOutline: { borderWidth: 1, borderColor: colors.borderStrong },
    chipWarning: { backgroundColor: colors.amberTint },
    // Tags: a quiet filled chip, as on the web app's device screen.
    chipTag: { backgroundColor: colors.surfaceRaised },
    chipText: { fontSize: 12 },
    headerButton: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    protocol: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: 5 },
    protocolText: {
      fontFamily: fonts.mono,
      fontSize: 10.5,
      fontWeight: '700',
      letterSpacing: 0.6,
    },
    button: {
      minHeight: 46,
      paddingHorizontal: 16,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      overflow: 'hidden',
    },
    buttonText: { fontSize: 16, fontWeight: '600' },
    sectionTitle: {
      marginHorizontal: 12,
      fontSize: 13,
      color: colors.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    section: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      overflow: 'hidden',
    },
    sectionFooter: {
      marginHorizontal: 12,
      fontSize: 13,
      lineHeight: 18,
      color: colors.textMuted,
    },
    row: {
      minHeight: 46,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    rowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    rowLabel: { fontSize: 16, color: colors.text, flexGrow: 1 },
    rowValue: {
      fontSize: 16,
      color: colors.textMuted,
      flexShrink: 1,
      textAlign: 'right',
    },
  });
