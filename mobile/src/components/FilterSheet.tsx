import { X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NO_CRITERIA, type Criteria, type Option } from '@/lib/filters';
import { type Colors, useStyles, useTheme } from '@/theme';

type Multi = 'areaIds' | 'categoryIds' | 'tagNames' | 'protocols';

export interface FilterChoices {
  areas: Option[];
  categories: Option[];
  tags: Option[];
  protocols: Option[];
  incomplete: number;
  retired: number;
}

/**
 * Every filter in one sheet. Options that match no device stay hidden (unless picked) behind
 * "Show all", so the sheet stays short. Changes are a draft until "Show N devices", which
 * previews how many devices the draft would show; closing the sheet drops the draft. Render it
 * only while open, so each opening starts from what's applied.
 */
export function FilterSheet({
  visible,
  criteria,
  choices,
  countFor,
  onApply,
  onClose,
}: {
  visible: boolean;
  criteria: Criteria;
  choices: FilterChoices;
  countFor: (c: Criteria) => number;
  onApply: (c: Criteria) => void;
  onClose: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [draft, setDraft] = useState(criteria);
  const [expanded, setExpanded] = useState<Multi[]>([]);

  const toggle = (key: Multi, value: string) =>
    setDraft((d) => {
      const list = d[key] as string[];
      const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
      return { ...d, [key]: next };
    });
  const clear = (key: Multi) => setDraft((d) => ({ ...d, [key]: [] }));
  const count = countFor(draft);

  const group = (title: string, key: Multi, options: Option[]) => {
    const picked = draft[key] as string[];
    const open = expanded.includes(key);
    const shown = open ? options : options.filter((o) => o.count > 0 || picked.includes(o.value));
    const hidden = options.length - shown.length;
    return (
      <View style={styles.group}>
        <Text style={styles.groupTitle}>{title}</Text>
        <View style={styles.pills}>
          <Pill label="All" selected={!picked.length} onPress={() => clear(key)} />
          {shown.map((o) => (
            <Pill
              key={`value:${o.value}`}
              label={o.label}
              count={o.count}
              selected={picked.includes(o.value)}
              onPress={() => toggle(key, o.value)}
            />
          ))}
          {hidden > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Show all ${options.length} ${title.toLowerCase()}, including ${hidden} with no devices`}
              onPress={() => setExpanded((e) => [...e, key])}
              hitSlop={6}
              style={styles.more}>
              <Text style={styles.moreText}>Show all {options.length}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 12, maxHeight: height * 0.85 }]}>
        <View style={styles.grabber} />
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">
            Filters
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12}>
            <X size={22} color={colors.textMuted} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          {choices.incomplete > 0 || choices.retired > 0 ? (
            <View style={styles.group}>
              <Text style={styles.groupTitle}>Show</Text>
              <View style={styles.pills}>
                {choices.incomplete > 0 ? (
                  <Pill
                    label="Incomplete only"
                    count={choices.incomplete}
                    tone="warning"
                    selected={draft.incompleteOnly}
                    onPress={() => setDraft((d) => ({ ...d, incompleteOnly: !d.incompleteOnly }))}
                  />
                ) : null}
                {choices.retired > 0 ? (
                  <Pill
                    label="Retired"
                    count={choices.retired}
                    selected={draft.showRetired}
                    onPress={() => setDraft((d) => ({ ...d, showRetired: !d.showRetired }))}
                  />
                ) : null}
              </View>
            </View>
          ) : null}
          {group('Areas', 'areaIds', choices.areas)}
          {choices.categories.length ? group('Categories', 'categoryIds', choices.categories) : null}
          {choices.tags.length ? group('Tags', 'tagNames', choices.tags) : null}
          {choices.protocols.length > 1 || draft.protocols.length
            ? group('Protocols', 'protocols', choices.protocols)
            : null}
        </ScrollView>
        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setDraft((d) => ({ ...NO_CRITERIA, search: d.search }));
            }}
            style={({ pressed }) => [styles.footerButton, styles.reset, pressed && { opacity: 0.7 }]}>
            <Text style={styles.resetText}>Reset</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              onApply(draft);
              onClose();
            }}
            style={({ pressed }) => [styles.footerButton, styles.apply, pressed && { opacity: 0.85 }]}>
            <Text style={styles.applyText}>
              {count === 0 ? 'No devices match' : `Show ${count} ${count === 1 ? 'device' : 'devices'}`}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function Pill({
  label,
  count,
  selected,
  onPress,
  radio,
  tone,
}: {
  label: string;
  count?: number;
  selected: boolean;
  onPress: () => void;
  /** One of a set (Sort by): announced as a radio button. */
  radio?: boolean;
  tone?: 'warning';
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const warning = tone === 'warning';
  const textColor = selected ? (warning ? colors.amber : colors.accentText) : colors.textSoft;
  return (
    <Pressable
      accessibilityRole={radio ? 'radio' : 'checkbox'}
      accessibilityState={radio ? { selected } : { checked: selected }}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [
        styles.pill,
        selected && (warning ? styles.pillWarning : styles.pillSelected),
        pressed && { opacity: 0.75 },
      ]}>
      <Text style={[styles.pillText, { color: textColor }, selected && { fontWeight: '600' }]}>{label}</Text>
      {count !== undefined ? <Text style={[styles.pillCount, selected && { color: textColor }]}>{count}</Text> : null}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: { backgroundColor: colors.menu, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8 },
    grabber: {
      alignSelf: 'center',
      width: 40,
      height: 5,
      borderRadius: 3,
      backgroundColor: colors.borderStrong,
      marginBottom: 4,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
      paddingVertical: 10,
    },
    title: { fontSize: 19, fontWeight: '700', color: colors.text },
    body: { paddingHorizontal: 18, paddingBottom: 8, gap: 16 },
    group: { gap: 8 },
    groupTitle: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
    pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    pill: {
      minHeight: 32,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    pillSelected: { borderColor: colors.accentBorder, backgroundColor: colors.accentTint },
    pillWarning: { borderColor: colors.amber, backgroundColor: colors.amberTint },
    pillText: { fontSize: 14 },
    more: { minHeight: 32, justifyContent: 'center', paddingHorizontal: 6 },
    moreText: { fontSize: 14, fontWeight: '600', color: colors.accentText },
    pillCount: { fontSize: 12, color: colors.textFaint, fontVariant: ['tabular-nums'] },
    footer: {
      flexDirection: 'row',
      gap: 12,
      paddingHorizontal: 18,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    footerButton: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    reset: { flex: 1, borderWidth: 1, borderColor: colors.borderStrong },
    resetText: { fontSize: 16, fontWeight: '600', color: colors.text },
    apply: { flex: 2, backgroundColor: colors.accent },
    applyText: { fontSize: 16, fontWeight: '600', color: '#ffffff' },
  });
