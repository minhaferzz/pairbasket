import { PROTOCOL_LABELS } from '@mattervault/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DeviceForm, fieldsFromValues, valuesFromDevice, type FormValues } from '@/components/DeviceForm';
import { Button, ProtocolBadge, Section } from '@/components/ui';
import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

/** Editing a saved device: its details and its codes. Needs the server. */
export default function EditDeviceScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshot, updateDevice } = useVault();
  const device = snapshot.devices.find((d) => d.id === id);
  const [values, setValues] = useState<FormValues | null>(device ? valuesFromDevice(device) : null);
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);

  if (!device || !values) {
    return (
      <View style={styles.missing}>
        <Text style={{ color: colors.textMuted }}>This device isn’t in your vault anymore.</Text>
      </View>
    );
  }

  const kept = device.codes.filter((c) => !removed.has(c.id));

  const save = async () => {
    setSaving(true);
    try {
      await updateDevice(device.id, {
        ...fieldsFromValues(values),
        ...(removed.size ? { codes: kept.map((c) => ({ id: c.id })) } : {}),
      });
      router.back();
    } catch (err) {
      Alert.alert('Couldn’t save', err instanceof Error ? err.message : 'Try again when you’re online.');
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
          title: 'Edit device',
          headerStyle: { backgroundColor: colors.surface },
          headerTitleStyle: { color: colors.text },
          headerLeft: () => (
            <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={8}>
              <Text style={styles.action}>Cancel</Text>
            </Pressable>
          ),
          headerRight: () =>
            saving ? (
              <ActivityIndicator color={colors.blueText} />
            ) : (
              <Pressable accessibilityRole="button" onPress={() => void save()} hitSlop={8}>
                <Text style={[styles.action, { fontWeight: '600' }]}>Save</Text>
              </Pressable>
            ),
        }}
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Section title="Pairing codes" footer={kept.length === 1 ? 'A device keeps at least one code.' : undefined}>
            {kept.map((c, i) => (
              <View key={c.id} style={[styles.code, i < kept.length - 1 && styles.divider]}>
                <ProtocolBadge protocol={c.protocol} />
                <Text style={styles.codeText} numberOfLines={1}>
                  {c.manualCode}
                </Text>
                {kept.length > 1 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${PROTOCOL_LABELS[c.protocol]} code`}
                    onPress={() => setRemoved((prev) => new Set(prev).add(c.id))}
                    hitSlop={8}>
                    <Text style={styles.remove}>Remove</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
          </Section>
          <Button
            title="Add another code"
            onPress={() => router.push({ pathname: '/add-code/[id]', params: { id: device.id } })}
          />
          <DeviceForm values={values} onChange={setValues} />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
  content: { padding: 16, gap: 18, paddingBottom: 48 },
  action: { color: colors.blueText, fontSize: 17, paddingHorizontal: 4 },
  code: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  codeText: { flex: 1, fontFamily: fonts.mono, fontSize: 15, color: colors.text },
  remove: { color: colors.red, fontSize: 15 },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
});
