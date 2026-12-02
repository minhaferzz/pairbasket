import { PROTOCOL_LABELS, detectProtocol, type Protocol } from '@pairbasket/shared';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { type Colors, fonts, useStyles, useTheme } from '@/theme';

import { Button } from './ui';

/**
 * Typing a code instead of scanning. Digits alone can be ambiguous, so the protocol is
 * guessed from the length (8 HomeKit, 11/21 Matter, 40 Z-Wave) and can be changed.
 */
export function TypeCodeSheet({
  visible,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  onClose: () => void;
  onSubmit: (payload: string, protocol?: Protocol) => Promise<void>;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  // The guess follows the digits until the person picks a protocol themselves.
  const [chosen, setChosen] = useState<Protocol | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const protocol = chosen ?? detectProtocol(text);

  const reset = () => {
    setText('');
    setChosen(null);
    setError(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(text.trim(), protocol ?? undefined);
      reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That code didn’t work.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" />
      <KeyboardAvoidingView behavior="padding">
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <Text style={styles.title}>Type a code</Text>
          <TextInput
            value={text}
            onChangeText={(t) => {
              setText(t);
              setChosen(null);
            }}
            autoFocus
            placeholder="3497-011-2332"
            placeholderTextColor={colors.textFaint}
            keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'visible-password'}
            autoCapitalize="characters"
            autoCorrect={false}
            style={styles.input}
            accessibilityLabel="Pairing code"
            onSubmitEditing={() => void submit()}
          />
          <View style={styles.protocols} accessibilityRole="radiogroup">
            {(['matter', 'homekit', 'zwave'] as const).map((p) => (
              <Pressable
                key={p}
                accessibilityRole="radio"
                accessibilityState={{ selected: protocol === p }}
                onPress={() => setChosen(p)}
                style={[styles.protocol, protocol === p && styles.protocolOn]}>
                <Text style={[styles.protocolText, protocol === p && { color: colors.accentText }]}>
                  {PROTOCOL_LABELS[p]}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.help}>
            Matter: 11 or 21 digits. HomeKit: 8 digits. Z-Wave: the full 40-digit DSK, not just the 5-digit PIN.
          </Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button title="Check code" tone="primary" busy={busy} disabled={!text.trim()} onPress={() => void submit()} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: { backgroundColor: colors.menu, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, gap: 12 },
    title: { fontSize: 18, fontWeight: '700', color: colors.text },
    input: {
      minHeight: 52,
      borderRadius: 12,
      paddingHorizontal: 14,
      backgroundColor: colors.background,
      color: colors.text,
      fontSize: 20,
      fontFamily: fonts.mono,
    },
    protocols: { flexDirection: 'row', gap: 8 },
    protocol: {
      flex: 1,
      minHeight: 40,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
    },
    protocolOn: { borderColor: colors.accentBorder, backgroundColor: colors.accentTint },
    protocolText: { color: colors.textSoft, fontWeight: '600' },
    help: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
    error: { color: colors.red, fontSize: 14 },
  });
