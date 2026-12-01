import { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type Colors, useStyles, useTheme } from '@/theme';

export interface PickerOption {
  value: string | null;
  label: string;
}

/**
 * A bottom sheet listing choices: areas, categories, status, filters. Optionally lets the
 * person add a new choice (a new area while editing a device).
 */
export function PickerSheet({
  visible,
  title,
  options,
  selected,
  onSelect,
  onClose,
  onCreate,
  createLabel = "New",
}: {
  visible: boolean;
  title: string;
  options: PickerOption[];
  selected: string | null;
  onSelect: (value: string | null) => void;
  onClose: () => void;
  onCreate?: (name: string) => Promise<void>;
  createLabel?: string;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    if (!onCreate || !draft.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(draft.trim());
      setDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t add it.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityLabel="Close"
      />
      <KeyboardAvoidingView behavior="padding">
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              hitSlop={10}
            >
              <Text style={styles.done}>Done</Text>
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 420 }}>
            {options.map((o) => {
              const isSelected = o.value === selected;
              return (
                <Pressable
                  key={o.value === null ? "null" : `value:${o.value}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => {
                    onSelect(o.value);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    pressed && { backgroundColor: colors.menuPressed },
                  ]}
                >
                  <Text
                    style={[
                      styles.optionText,
                      isSelected && {
                        color: colors.blueText,
                        fontWeight: "600",
                      },
                    ]}
                  >
                    {o.label}
                  </Text>
                  {isSelected ? <Text style={styles.check}>✓</Text> : null}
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
                style={[
                  styles.add,
                  (busy || !draft.trim()) && { opacity: 0.4 },
                ]}
              >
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
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  title: { fontSize: 17, fontWeight: "700", color: colors.text },
  done: { fontSize: 16, color: colors.blueText, fontWeight: "600" },
  option: {
    minHeight: 48,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  optionText: { fontSize: 16, color: colors.text },
  check: { fontSize: 16, color: colors.blueText },
  createRow: {
    flexDirection: "row",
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
    backgroundColor: colors.blue,
    justifyContent: "center",
  },
  addText: { color: "#ffffff", fontWeight: "600", fontSize: 16 },
  error: { color: colors.red, paddingHorizontal: 18, paddingTop: 8 },
});
