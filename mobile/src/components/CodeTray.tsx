import { PROTOCOL_LABELS } from '@pairbasket/shared';
import * as Clipboard from 'expo-clipboard';
import { Check, Copy, QrCode } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { type Colors, useStyles, useTheme } from '@/theme';

import { CodeLabel, zwavePin, type LabelCode } from './CodeLabel';
import { Button } from './ui';

const USAGE: Record<LabelCode['protocol'], string> = {
  matter: 'For a new or reset device. Already set up? Share it from your current app.',
  homekit: 'For a new or reset accessory. Already in Apple Home? Invite people instead.',
  zwave: 'Type the PIN when your controller asks while adding it securely.',
};

/**
 * The device screen's codes: a switch when there's more than one, the sticker-style label,
 * and Copy code (Copy PIN for Z-Wave) / Copy QR text, as on the web.
 */
export function CodeTray<T extends LabelCode & { id?: string }>({
  codes,
  below,
  onShow,
}: {
  codes: T[];
  /** Shown under the usage line for the code currently selected, such as its technical details. */
  below?: (code: T) => ReactNode;
  /** Told which code is shown, so the screen can export that one. */
  onShow?: (code: T) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const [index, setIndex] = useState(0);
  const [copied, setCopied] = useState<'code' | 'qr' | null>(null);
  const code = codes[Math.min(index, codes.length - 1)];

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  useEffect(() => {
    if (code) onShow?.(code);
  }, [code, onShow]);

  if (!code) return null;
  const isZWave = code.protocol === 'zwave';
  const typed = isZWave ? zwavePin(code) : code.manualCode;

  const copy = async (what: 'code' | 'qr') => {
    await Clipboard.setStringAsync(what === 'code' ? typed : (code.qrPayload ?? ''));
    setCopied(what);
  };

  return (
    <View style={{ gap: 12 }}>
      {codes.length > 1 ? (
        <View style={styles.switch} accessibilityRole="tablist">
          {codes.map((c, i) => (
            <Pressable
              key={c.id ?? `${c.protocol}-${i}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: i === index }}
              onPress={() => setIndex(i)}
              style={[styles.tab, i === index && styles.tabOn]}>
              <Text style={[styles.tabText, i === index && { color: colors.text }]}>{PROTOCOL_LABELS[c.protocol]}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.tray}>
        <CodeLabel code={code} />
        <View style={styles.buttons}>
          <Button
            style={{ flex: 1 }}
            tone="primary"
            icon={
              copied === 'code' ? (
                <Check size={17} color={colors.onAccent} />
              ) : (
                <Copy size={17} color={colors.onAccent} />
              )
            }
            title={copied === 'code' ? 'Copied' : isZWave ? 'Copy PIN' : 'Copy code'}
            onPress={() => void copy('code')}
          />
          {code.qrPayload ? (
            <Button
              style={{ flex: 1 }}
              icon={
                copied === 'qr' ? <Check size={17} color={colors.text} /> : <QrCode size={17} color={colors.text} />
              }
              title={copied === 'qr' ? 'Copied' : 'Copy QR text'}
              onPress={() => void copy('qr')}
            />
          ) : null}
        </View>
      </View>
      <Text style={styles.usage}>{USAGE[code.protocol]}</Text>
      {below?.(code)}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    switch: {
      flexDirection: 'row',
      padding: 3,
      borderRadius: 10,
      backgroundColor: colors.surfaceRaised,
    },
    tab: {
      flex: 1,
      minHeight: 36,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tabOn: { backgroundColor: colors.borderStrong },
    tabText: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
    tray: {
      backgroundColor: colors.tray,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 18,
      padding: 16,
      gap: 14,
    },
    buttons: { flexDirection: 'row', gap: 8 },
    usage: {
      fontSize: 13,
      lineHeight: 18,
      color: colors.textMuted,
      marginHorizontal: 4,
    },
  });
