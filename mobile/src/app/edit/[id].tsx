import { PROTOCOL_LABELS } from '@pairbasket/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormScroll } from '@/components/FormScroll';
import { DeviceForm, fieldsFromValues, valuesFromDevice, type FormValues } from '@/components/DeviceForm';
import { readable } from '@/components/Layout';
import { Button, HeaderButton, ProtocolBadge, Section } from '@/components/ui';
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
  // Forgetting the device's id from an import waits for Save, like everything else here.
  const [forgetExternalId, setForgetExternalId] = useState(false);

  if (!device || !values) {
    return (
      <View style={styles.missing}>
        <Text style={{ color: colors.textMuted }}>This device isn’t in PairBasket anymore.</Text>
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
        ...(forgetExternalId ? { externalId: null } : {}),
      });
      router.back();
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
          title: 'Edit device',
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
              <HeaderButton onPress={() => void save()}>
                <Text style={[styles.action, { fontWeight: '600' }]}>Save</Text>
              </HeaderButton>
            ),
        }}
      />
      <FormScroll contentContainerStyle={[styles.content, readable]}>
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
        {device.externalId ? (
          <Section
            title="Id from an import"
            footer={
              forgetExternalId
                ? 'Forgotten when you save. An import finds this device by its codes from then on.'
                : 'Imports find this device by it.'
            }>
            <View style={styles.code}>
              <Text style={[styles.codeText, forgetExternalId && styles.forgotten]} numberOfLines={1}>
                {device.externalSource ? `${device.externalId} · ${device.externalSource}` : device.externalId}
              </Text>
              <Pressable accessibilityRole="button" onPress={() => setForgetExternalId((f) => !f)} hitSlop={8}>
                <Text style={forgetExternalId ? styles.action : styles.remove}>
                  {forgetExternalId ? 'Undo' : 'Forget'}
                </Text>
              </Pressable>
            </View>
          </Section>
        ) : null}
      </FormScroll>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: 18, paddingBottom: 48 },
    action: { color: colors.accentText, fontSize: 17, paddingHorizontal: 4 },
    code: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
    divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    codeText: { flex: 1, fontFamily: fonts.mono, fontSize: 15, color: colors.text },
    remove: { color: colors.red, fontSize: 15 },
    forgotten: { color: colors.textMuted, textDecorationLine: 'line-through' },
    missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  });
