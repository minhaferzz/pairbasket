import { parsePairingInput, type Protocol } from '@pairbasket/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';

import { CodeLabel } from '@/components/CodeLabel';
import { DeviceForm, EMPTY_VALUES, fieldsFromValues, type FormValues } from '@/components/DeviceForm';
import { type Colors, useStyles, useTheme } from '@/theme';
import { HeaderButton } from '@/components/ui';
import { useVault } from '@/vault';

/** Saving a scanned or typed code as a new device, on the phone (and the server at the next sync). */
export default function NewDeviceScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const params = useLocalSearchParams<{ payload: string; protocol?: string; name?: string; manufacturer?: string }>();
  const { saveNewDevice } = useVault();
  const [values, setValues] = useState<FormValues>({
    ...EMPTY_VALUES,
    name: params.name ?? '',
    manufacturer: params.manufacturer ?? '',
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
      const device = await saveNewDevice({ ...fieldsFromValues(values), codes: [{ payload: params.payload, protocol }] });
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
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {code ? <CodeLabel code={code} /> : <Text style={styles.error}>This code couldn’t be read.</Text>}
          <DeviceForm values={values} onChange={setValues} />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: 18, paddingBottom: 48 },
    action: { color: colors.accentText, fontSize: 17, paddingHorizontal: 4 },
    bold: { fontWeight: '600' },
    error: { color: colors.red, fontSize: 15 },
  });
