import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from '@/theme';

import { Button } from './ui';

/** Adding, changing or removing the away address (Tailscale or another address that works from anywhere). */
export function AddressSheet({
  visible,
  initial,
  onClose,
  onSave,
}: {
  visible: boolean;
  initial: string;
  onClose: () => void;
  onSave: (url: string | null) => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(value);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That address doesn’t look right.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} onShow={() => setText(initial)}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <KeyboardAvoidingView behavior="padding">
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <Text style={styles.title}>Away address</Text>
          <Text style={styles.help}>
            How to reach your vault when you’re not on your home Wi-Fi, such as its Tailscale address
            (tower.your-tailnet.ts.net:8484 or 100.x.y.z:8484).
          </Text>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="tower.your-tailnet.ts.net:8484"
            placeholderTextColor={colors.textFaint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={styles.input}
            accessibilityLabel="Away address"
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button title="Save" tone="primary" busy={busy} disabled={!text.trim()} onPress={() => void save(text)} />
          {initial ? <Button title="Remove away address" tone="destructive" onPress={() => void save(null)} /> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: colors.menu, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, gap: 12 },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  help: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  input: {
    minHeight: 50,
    borderRadius: 12,
    paddingHorizontal: 14,
    backgroundColor: colors.background,
    color: colors.text,
    fontSize: 16,
  },
  error: { color: colors.red, fontSize: 14, lineHeight: 19 },
});
