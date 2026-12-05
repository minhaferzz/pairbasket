import type { Protocol } from '@pairbasket/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Scanner } from '@/components/Scanner';
import { TypeCodeSheet } from '@/components/TypeCodeSheet';
import { Button, HeaderButton } from '@/components/ui';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

/** Scanning a second sticker (HomeKit next to Matter, say) onto a device being edited. */
export default function AddCodeScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshot, checkCode, addCode } = useVault();
  const device = snapshot.devices.find((d) => d.id === id);
  const [problem, setProblem] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  // Edge to edge on Android: the sheet sits above the navigation bar, not under it.
  const insets = useSafeAreaInsets();
  const name = device?.name?.trim() || device?.model || 'this device';

  const add = async (payload: string, protocol?: Protocol) => {
    setProblem(null);
    try {
      const checked = await checkCode(payload, protocol);
      if (checked.duplicateDeviceId === id) throw new Error(`${name} already has this code.`);
      await addCode(id, payload, protocol);
      router.back();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'That code couldn’t be added.');
      throw err;
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTitleAlign: 'center',
          title: `Add a code · ${name}`,
          headerStyle: { backgroundColor: colors.surface },
          headerTitleStyle: { color: colors.text },
          headerLeft: () => (
            <HeaderButton onPress={() => router.back()}>
              <Text style={styles.action}>Cancel</Text>
            </HeaderButton>
          ),
        }}
      />
      <Scanner
        hint="Scan the other sticker"
        // Not while the code is being typed: a sticker in view would be added behind the sheet.
        paused={typing}
        onCode={(d) => add(d).catch(() => undefined)}
        overlay={
          <View style={[styles.sheet, { bottom: insets.bottom + 16 }]}>
            {problem ? <Text style={styles.problem}>{problem}</Text> : null}
            <Button title="Type a code instead" tone="plain" onPress={() => setTyping(true)} />
          </View>
        }
      />
      <TypeCodeSheet
        visible={typing}
        onClose={() => setTyping(false)}
        onSubmit={async (payload, protocol) => {
          await add(payload, protocol);
          setTyping(false);
        }}
      />
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    action: { color: colors.accentText, fontSize: 17, paddingHorizontal: 4 },
    sheet: {
      position: 'absolute',
      left: 8,
      right: 8,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: 22,
      padding: 12,
      gap: 8,
    },
    problem: { color: colors.amber, fontSize: 14, lineHeight: 19, paddingHorizontal: 6 },
  });
