import { useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';

import { type Colors, useStyles, useTheme } from '@/theme';
import type { AddressCheck } from '@/vault';

import { Sheet } from './Sheet';
import { Button } from './ui';
import { here } from '@/lib/hardware';

const COPY = {
  home: {
    title: 'Home address',
    help: 'How to reach PairBasket on your home Wi-Fi, such as 192.168.1.20:8484 or tower.local:8484.',
    placeholder: '192.168.1.20:8484',
  },
  away: {
    title: 'Away address',
    help: 'How to reach PairBasket when you’re not on your home Wi-Fi, such as its Tailscale address (tower.your-tailnet.ts.net:8484 or 100.x.y.z:8484).',
    placeholder: 'tower.your-tailnet.ts.net:8484',
  },
} as const;

const RESULT: Record<Exclude<AddressCheck, 'removed'>, { text: string; good: boolean }> = {
  verified: { text: '✓ PairBasket answered here.', good: true },
  unreachable: {
    text: 'Saved. It couldn’t be checked from here; it will be used once PairBasket answers there.',
    good: false,
  },
  outdated: {
    text: 'Saved. Something answered, but it needs a newer PairBasket server before the app can use it.',
    good: false,
  },
  revoked: {
    text: `Saved. PairBasket answered there, but this ${here()} was disconnected in the web app: choose Connect again in Settings.`,
    good: false,
  },
  unrecognized: {
    text: 'Saved, but something else answered there: not your PairBasket, or the key doesn’t match. The key won’t be sent to it.',
    good: false,
  },
};

/** Changing the home address, or adding, changing or removing the away address. */
export function AddressSheet({
  kind,
  visible,
  initial,
  onClose,
  onSave,
}: {
  kind: 'home' | 'away';
  visible: boolean;
  initial: string;
  onClose: () => void;
  onSave: (url: string | null) => Promise<AddressCheck>;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const copy = COPY[kind];
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AddressCheck | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (value: string | null) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const check = await onSave(value);
      if (check === 'removed') onClose();
      else setResult(check);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That address doesn’t look right.');
    } finally {
      setBusy(false);
    }
  };

  const shown = result && result !== 'removed' ? RESULT[result] : null;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onShow={() => {
        setText(initial);
        setError(null);
        setResult(null);
      }}>
      <Text style={styles.title}>{copy.title}</Text>
      <Text style={styles.help}>{copy.help}</Text>
      <TextInput
        value={text}
        onChangeText={(t) => {
          setText(t);
          setResult(null);
        }}
        placeholder={copy.placeholder}
        placeholderTextColor={colors.textFaint}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={styles.input}
        accessibilityLabel={copy.title}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {shown ? (
        <Text
          style={[styles.result, { color: shown.good ? colors.green : colors.amber }]}
          accessibilityLiveRegion="polite">
          {shown.text}
        </Text>
      ) : null}
      {shown ? (
        <Button title="Done" tone="primary" onPress={onClose} />
      ) : (
        <Button
          title={busy ? 'Checking…' : 'Save'}
          tone="primary"
          busy={busy}
          disabled={!text.trim() || busy}
          onPress={() => void save(text)}
        />
      )}
      {kind === 'away' && initial && !shown ? (
        <Button title="Remove away address" tone="destructive" onPress={() => void save(null)} />
      ) : null}
    </Sheet>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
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
    result: { fontSize: 14, lineHeight: 20 },
  });
