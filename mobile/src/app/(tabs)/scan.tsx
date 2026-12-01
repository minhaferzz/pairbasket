import { PROTOCOL_LABELS, PairingCodeError, type Protocol } from '@mattervault/shared';
import { scanFromURLAsync } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useIsFocused, useRouter } from 'expo-router';
import { ImageIcon, Keyboard } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PickerSheet } from '@/components/PickerSheet';
import { Scanner } from '@/components/Scanner';
import { TypeCodeSheet } from '@/components/TypeCodeSheet';
import { Button, ProtocolBadge } from '@/components/ui';
import { pairingCodesIn, type PhotoCode } from '@/lib/photoCodes';
import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { useVault, type CheckedCode } from '@/vault';

export default function ScanScreen() {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const router = useRouter();
  const focused = useIsFocused();
  const { checkCode, snapshot } = useVault();
  const [found, setFound] = useState<CheckedCode | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  // Choosing a photo: the live scanner pauses meanwhile, so it can't read a code behind the picker.
  const [picking, setPicking] = useState(false);
  const [photoCodes, setPhotoCodes] = useState<PhotoCode[] | null>(null);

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

  /** Reads the pairing code from a photo already on the phone: a sticker photographed before
   * the device was installed, or a screenshot. Only QR codes can be read from a photo. */
  const choosePhoto = async () => {
    setProblem(null);
    setPicking(true);
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        // Android reads a QR from a photo only when it fills most of the image, so offer a crop.
        allowsEditing: Platform.OS === 'android',
        quality: 1,
      });
      const uri = picked.canceled ? null : picked.assets[0]?.uri;
      if (!uri) return;
      const results = await scanFromURLAsync(uri, ['qr']);
      const codes = pairingCodesIn(results.map((r) => r.data));
      if (codes.length === 1) {
        await check(codes[0]!.payload).catch(() => undefined);
      } else if (codes.length > 1) {
        setPhotoCodes(codes);
      } else if (results.length) {
        setProblem('That photo has a QR code, but it isn’t a pairing code. Choose a photo of the device’s sticker.');
      } else {
        setProblem(
          Platform.OS === 'android'
            ? 'No QR code found in that photo. Try again and crop close around the QR code.'
            : 'No QR code found in that photo. Make sure the QR code is sharp and not cut off. Printed digits can’t be read from a photo; type them instead.',
        );
      }
    } catch (err) {
      setProblem(`Couldn’t read that photo. ${err instanceof Error ? err.message : ''}`.trim());
    } finally {
      setPicking(false);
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
      <View style={styles.row}>
        <Button
          title="Type code"
          icon={<Keyboard size={17} color={colors.text} />}
          style={{ flex: 1 }}
          onPress={() => setTyping(true)}
        />
        <Button
          title="Choose photo"
          icon={picking ? <ActivityIndicator size="small" color={colors.text} /> : <ImageIcon size={17} color={colors.text} />}
          style={{ flex: 1 }}
          disabled={picking}
          onPress={() => void choosePhoto()}
        />
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      {focused ? (
        <Scanner hint="Point at the QR on the sticker or box" paused={!!found || picking || !!photoCodes} onCode={(d) => check(d).catch(() => undefined)} overlay={sheet} />
      ) : (
        <View style={{ flex: 1 }} />
      )}
      <PickerSheet
        visible={!!photoCodes}
        title="Which code?"
        selected={null}
        options={(photoCodes ?? []).map((c) => ({ value: c.payload, label: `${PROTOCOL_LABELS[c.protocol]} · ${c.manualCode}` }))}
        onSelect={(payload) => {
          setPhotoCodes(null);
          if (payload) void check(payload).catch(() => undefined);
        }}
        onClose={() => setPhotoCodes(null)}
      />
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
