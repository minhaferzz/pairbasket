import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { type Colors, useStyles, useTheme } from '@/theme';

export interface PickerOption {
  value: string | null;
  label: string;
  /** How many devices this choice would show, as in the web app's filter menus. */
  count?: number;
  /** Shown in red, for an action like Delete. */
  destructive?: boolean;
  /** Drawn before the label, for a menu of actions. */
  icon?: ReactNode;
}

/**
 * A bottom sheet listing choices: areas, categories, status, filters. One choice closes it;
 * with `multiple`, choices toggle (filters) and Done closes. Optionally lets the person add
 * a new choice (a new area while editing a device).
 */
export function PickerSheet({
  visible,
  title,
  options,
  selected,
  onSelect,
  onClose,
  onCreate,
  createLabel = 'New',
  multiple,
}: {
  visible: boolean;
  title: string;
  options: PickerOption[];
  selected: string | null;
  onSelect: (value: string | null) => void;
  onClose: () => void;
  onCreate?: (name: string) => Promise<void>;
  createLabel?: string;
  /** Pick several: the chosen values and a setter. `selected`/`onSelect` are then unused. */
  multiple?: { values: string[]; onChange: (values: string[]) => void };
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    if (!onCreate || !draft.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(draft.trim());
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t add it.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <KeyboardAvoidingView behavior="padding">
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            <View style={styles.headerActions}>
              {multiple?.values.length ? (
                <Pressable onPress={() => multiple.onChange([])} accessibilityRole="button" hitSlop={10}>
                  <Text style={styles.clear}>Clear</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={onClose} accessibilityRole="button" hitSlop={10}>
                <Text style={styles.done}>Done</Text>
              </Pressable>
            </View>
          </View>
          <ScrollView style={{ maxHeight: 420 }}>
            {options.map((o) => {
              const isSelected = multiple
                ? o.value !== null && multiple.values.includes(o.value)
                : o.value === selected;
              return (
                <Pressable
                  key={o.value === null ? 'null' : `value:${o.value}`}
                  accessibilityRole={multiple ? 'checkbox' : 'button'}
                  accessibilityState={multiple ? { checked: isSelected } : { selected: isSelected }}
                  onPress={() => {
                    if (multiple) {
                      const v = o.value;
                      if (v === null) return;
                      multiple.onChange(isSelected ? multiple.values.filter((x) => x !== v) : [...multiple.values, v]);
                      return;
                    }
                    onSelect(o.value);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    o.destructive && styles.destructive,
                    pressed && { backgroundColor: colors.menuPressed },
                  ]}>
                  <View style={styles.optionStart}>
                    {o.icon}
                    <Text
                      style={[
                        styles.optionText,
                        o.destructive && { color: colors.red, fontWeight: '600' },
                        isSelected && {
                          color: colors.accentText,
                          fontWeight: '600',
                        },
                      ]}>
                      {o.label}
                    </Text>
                  </View>
                  <View style={styles.optionEnd}>
                    {o.count !== undefined ? <Text style={styles.count}>{o.count}</Text> : null}
                    {isSelected ? <Text style={styles.check}>✓</Text> : multiple ? <View style={styles.box} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
          {onCreate ? (
            <View style={styles.createRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder={`${createLabel} name`}
                placeholderTextColor={colors.textFaint}
                style={styles.input}
                returnKeyType="done"
                onSubmitEditing={() => void create()}
                accessibilityLabel={`${createLabel} name`}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy || !draft.trim()}
                onPress={() => void create()}
                style={[styles.add, (busy || !draft.trim()) && { opacity: 0.4 }]}>
                <Text style={styles.addText}>Add</Text>
              </Pressable>
            </View>
          ) : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: {
      backgroundColor: colors.menu,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingTop: 8,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
      paddingVertical: 12,
    },
    title: { fontSize: 17, fontWeight: '700', color: colors.text },
    done: { fontSize: 16, color: colors.accentText, fontWeight: '600' },
    clear: { fontSize: 16, color: colors.textMuted },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 20 },
    optionEnd: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    count: { fontSize: 14, color: colors.textMuted, fontVariant: ['tabular-nums'] },
    box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: colors.borderStrong },
    option: {
      minHeight: 48,
      paddingHorizontal: 18,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    /** Set apart from the actions above it. */
    destructive: { marginTop: 8, borderTopWidth: 1 },
    optionStart: { flexDirection: 'row', alignItems: 'center', gap: 14, flexShrink: 1 },
    optionText: { fontSize: 16, color: colors.text },
    check: { fontSize: 16, color: colors.accentText },
    createRow: {
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 12,
    },
    input: {
      flex: 1,
      minHeight: 44,
      borderRadius: 10,
      paddingHorizontal: 12,
      backgroundColor: colors.background,
      color: colors.text,
      fontSize: 16,
    },
    add: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 10,
      backgroundColor: colors.accent,
      justifyContent: 'center',
    },
    addText: { color: '#ffffff', fontWeight: '600', fontSize: 16 },
    error: { color: colors.red, paddingHorizontal: 18, paddingTop: 8 },
  });
