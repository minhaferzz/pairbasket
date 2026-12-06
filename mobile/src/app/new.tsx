import { parsePairingInput, type Protocol } from '@pairbasket/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { ActivityIndicator, Alert, StyleSheet, Switch, Text, View } from 'react-native';

import { FormScroll } from '@/components/FormScroll';
import { CodeLabel } from '@/components/CodeLabel';
import { DeviceForm, EMPTY_VALUES, fieldsFromValues, type FormValues } from '@/components/DeviceForm';
import { type Colors, useStyles, useTheme } from '@/theme';
import { readable } from '@/components/Layout';
import { HeaderButton } from '@/components/ui';
import { areaIdNamed, homeAssistantLink, linkFailedMessage } from '@/lib/homeAssistantScan';
import { useVault } from '@/vault';

/** Saving a scanned or typed code as a new device, on the phone (and the server at the next sync). */
export default function NewDeviceScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const params = useLocalSearchParams<{
    payload: string;
    protocol?: string;
    name?: string;
    manufacturer?: string;
    /** The photo the code was read from (Choose photo on the Scan tab). */
    photo?: string;
    /** The Home Assistant device to link it to, and its model and area (see homeAssistantScan). */
    ha?: string;
    model?: string;
    area?: string;
  }>();
  const { saveNewDevice, setStickerPhoto, updateDevice, snapshot } = useVault();
  const [keepPhoto, setKeepPhoto] = useState(true);
  const [values, setValues] = useState<FormValues>({
    ...EMPTY_VALUES,
    name: params.name ?? '',
    manufacturer: params.manufacturer ?? '',
    model: params.model ?? '',
    areaId: areaIdNamed(snapshot.areas, params.area),
  });
  const [saving, setSaving] = useState(false);

  const protocol = (params.protocol || undefined) as Protocol | undefined;
  const code = useMemo(() => {
    try {
      const parsed = parsePairingInput(params.payload, protocol);
      return { protocol: parsed.protocol, manualCode: parsed.manualCode, qrPayload: parsed.qrPayload };
    } catch {
      return null;
    }
  }, [params.payload, protocol]);

  const save = async () => {
    if (!code) return;
    setSaving(true);
    try {
      const device = await saveNewDevice({
        ...fieldsFromValues(values),
        codes: [{ payload: params.payload, protocol }],
      });
      if (params.photo && keepPhoto) await setStickerPhoto(device.id, params.photo).catch(() => undefined);
      // Saved either way: a link that fails is said, and can be made from Edit.
      if (params.ha) {
        await updateDevice(device.id, homeAssistantLink(params.ha)).catch((err: unknown) =>
          Alert.alert('Saved, but not linked to Home Assistant', linkFailedMessage(err))
        );
      }
      router.dismissTo({ pathname: '/devices/[id]', params: { id: device.id } });
    } catch (err) {
      Alert.alert('Couldn’t save', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTitleAlign: 'center',
          title: 'New device',
          headerStyle: { backgroundColor: colors.surface },
          headerTitleStyle: { color: colors.text },
          headerLeft: () => (
            <HeaderButton onPress={() => router.back()}>
              <Text style={styles.action}>Cancel</Text>
            </HeaderButton>
          ),
          headerRight: () =>
            saving ? (
              <ActivityIndicator color={colors.accentText} />
            ) : (
              <HeaderButton onPress={() => void save()} disabled={!code}>
                <Text style={[styles.action, styles.bold]}>Save</Text>
              </HeaderButton>
            ),
        }}
      />
      <FormScroll contentContainerStyle={[styles.content, readable]}>
        {code ? <CodeLabel code={code} /> : <Text style={styles.error}>This code couldn’t be read.</Text>}
        {params.photo ? (
          <View style={styles.photoCard}>
            <Image source={{ uri: params.photo }} style={styles.photo} contentFit="cover" />
            <Text style={styles.photoLabel}>Save the sticker photo with the device</Text>
            <Switch
              trackColor={{ false: colors.switchOff, true: colors.accent }}
              thumbColor="#ffffff"
              value={keepPhoto}
              onValueChange={setKeepPhoto}
              accessibilityLabel="Save the sticker photo with the device"
            />
          </View>
        ) : null}
        {params.ha ? <Text style={styles.linkNote}>Linked to its Home Assistant device when you save it.</Text> : null}
        <DeviceForm values={values} onChange={setValues} />
      </FormScroll>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: 18, paddingBottom: 48 },
    action: { color: colors.accentText, fontSize: 17, paddingHorizontal: 4 },
    bold: { fontWeight: '600' },
    error: { color: colors.red, fontSize: 15 },
    linkNote: { color: colors.textMuted, fontSize: 14, lineHeight: 19 },
    photoCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    photo: { width: 56, height: 56, borderRadius: 8, backgroundColor: colors.surfaceRaised },
    photoLabel: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 20 },
  });
