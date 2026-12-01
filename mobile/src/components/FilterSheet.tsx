import { X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NO_CRITERIA, SORT_LABELS, type Criteria, type Option, type SortBy } from '@/lib/filters';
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
 * Every filter and the sort in one sheet. Changes are a draft until "Show N devices", which
 * previews how many devices the draft would show; closing the sheet drops the draft. Render it
 * only while open, so each opening starts from what's applied.
 */
export function FilterSheet({
  visible,
  criteria,
  sortBy,
  choices,
  countFor,
  onApply,
  onClose,
}: {
  visible: boolean;
  criteria: Criteria;
  sortBy: SortBy;
  choices: FilterChoices;
  countFor: (c: Criteria) => number;
  onApply: (c: Criteria, sortBy: SortBy) => void;
  onClose: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [draft, setDraft] = useState(criteria);
  const [draftSort, setDraftSort] = useState(sortBy);

  const toggle = (key: Multi, value: string) =>
    setDraft((d) => {
      const list = d[key] as string[];
      const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
      return { ...d, [key]: next };
    });
  const clear = (key: Multi) => setDraft((d) => ({ ...d, [key]: [] }));
  const count = countFor(draft);

  const group = (title: string, key: Multi, options: Option[]) => (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>{title}</Text>
      <View style={styles.pills}>
        <Pill label="All" selected={!(draft[key] as string[]).length} onPress={() => clear(key)} />
        {options.map((o) => (
          <Pill
            key={`value:${o.value}`}
            label={o.label}
            count={o.count}
            selected={(draft[key] as string[]).includes(o.value)}
            onPress={() => toggle(key, o.value)}
          />
        ))}
      </View>
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 12, maxHeight: height * 0.85 }]}>
        <View style={styles.grabber} />
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">
            Filters and sort
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12}>
            <X size={22} color={colors.textMuted} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.group}>
            <Text style={styles.groupTitle}>Sort by</Text>
            <View style={styles.pills}>
              {(Object.keys(SORT_LABELS) as SortBy[]).map((s) => (
                <Pill key={s} label={SORT_LABELS[s]} selected={draftSort === s} radio onPress={() => setDraftSort(s)} />
              ))}
            </View>
          </View>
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
              setDraftSort('updated');
            }}
            style={({ pressed }) => [styles.footerButton, styles.reset, pressed && { opacity: 0.7 }]}>
            <Text style={styles.resetText}>Reset</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              onApply(draft, draftSort);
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
  const textColor = selected ? (warning ? colors.amber : colors.blueText) : colors.textSoft;
  return (
    <Pressable
      accessibilityRole={radio ? 'radio' : 'checkbox'}
      accessibilityState={radio ? { selected } : { checked: selected }}
      onPress={onPress}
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
    body: { paddingHorizontal: 18, paddingBottom: 8, gap: 18 },
    group: { gap: 10 },
    groupTitle: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
    pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    pill: {
      minHeight: 38,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    pillSelected: { borderColor: colors.blueBorder, backgroundColor: colors.blueTint },
    pillWarning: { borderColor: colors.amber, backgroundColor: colors.amberTint },
    pillText: { fontSize: 15 },
    pillCount: { fontSize: 13, color: colors.textFaint, fontVariant: ['tabular-nums'] },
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
    apply: { flex: 2, backgroundColor: colors.blue },
    applyText: { fontSize: 16, fontWeight: '600', color: '#ffffff' },
  });
