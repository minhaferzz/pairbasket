import { PairingCodeError, type Protocol } from '@mattervault/shared';
import { useIsFocused, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Scanner } from '@/components/Scanner';
import { TypeCodeSheet } from '@/components/TypeCodeSheet';
import { Button, ProtocolBadge } from '@/components/ui';
import { type Colors, fonts, useStyles } from '@/theme';
import { useVault, type CheckedCode } from '@/vault';

export default function ScanScreen() {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const focused = useIsFocused();
  const { checkCode, snapshot } = useVault();
  const [found, setFound] = useState<CheckedCode | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);

  const check = async (payload: string, protocol?: Protocol) => {
    try {
      setProblem(null);
      setFound(await checkCode(payload, protocol));
    } catch (err) {
      if (payload.trim().startsWith('{') && payload.includes('apiKey')) {
        setProblem('That’s the connection QR. You’re already connected; scan a device’s sticker instead.');
      } else {
        setProblem(err instanceof PairingCodeError || err instanceof Error ? err.message : 'Not a pairing code.');
      }
      throw err;
    }
  };

  const existing = found?.duplicateDeviceId ? snapshot.devices.find((d) => d.id === found.duplicateDeviceId) : null;
  const existingName = existing?.name?.trim() || existing?.model || 'a saved device';
  const blocked = !!found?.duplicateDeviceId && found.duplicateBlocking;

  const sheet = found ? (
    <View style={styles.sheet}>
      <View style={styles.sheetTop}>
        <ProtocolBadge protocol={found.protocol} />
        <Text style={styles.source}>{found.checkedOnline ? 'Checked with your vault' : 'Read on this phone'}</Text>
      </View>
      <View style={{ gap: 3 }}>
        <Text style={styles.code} selectable>
          {found.manualCode}
        </Text>
        <Text style={styles.sub}>
          {found.duplicateDeviceId
            ? blocked
              ? `Already saved as ${existingName}.`
              : `${existingName} has this setup code too. Some devices share a default code.`
            : [found.manufacturer, found.suggestedName].filter(Boolean).join(' · ') || 'New code'}
        </Text>
      </View>
      <View style={styles.row}>
        <Button title="Scan another" style={{ flex: 1 }} onPress={() => setFound(null)} />
        {blocked && existing ? (
          <Button
            title="Open it"
            tone="primary"
            style={{ flex: 1 }}
            onPress={() => {
              setFound(null);
              router.push({ pathname: '/devices/[id]', params: { id: existing.id } });
            }}
          />
        ) : (
          <Button
            title="Save device"
            tone="primary"
            style={{ flex: 1 }}
            onPress={() => {
              const code = found;
              setFound(null);
              router.push({
                pathname: '/new',
                params: {
                  payload: code.payload,
                  protocol: code.protocol,
                  name: code.suggestedName ?? '',
                  manufacturer: code.manufacturer ?? '',
                },
              });
            }}
          />
        )}
      </View>
    </View>
  ) : (
    <View style={styles.sheet}>
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
      <Button title="Type a code instead" tone="plain" onPress={() => setTyping(true)} />
    </View>
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      {focused ? (
        <Scanner hint="Point at the QR on the sticker or box" paused={!!found} onCode={(d) => check(d).catch(() => undefined)} overlay={sheet} />
      ) : (
        <View style={{ flex: 1 }} />
      )}
      <TypeCodeSheet
        visible={typing}
        onClose={() => setTyping(false)}
        onSubmit={async (payload, protocol) => {
          await check(payload, protocol);
          setTyping(false);
        }}
      />
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  sheet: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 22,
    padding: 16,
    gap: 12,
  },
  sheetTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  source: { color: colors.textMuted, fontSize: 13 },
  code: { color: colors.text, fontSize: 22, fontWeight: '600', fontFamily: fonts.mono },
  sub: { color: colors.textMuted, fontSize: 14, lineHeight: 19 },
  row: { flexDirection: 'row', gap: 8 },
  problem: { color: colors.amber, fontSize: 14, lineHeight: 19 },
});
