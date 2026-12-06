import {
  HOME_ASSISTANT_SOURCE,
  KEEP_LINK,
  PROTOCOL_LABELS,
  externalIdFor,
  externalLinkChange,
  externalSourceLabel,
  parseHomeAssistantDeviceId,
  type ExternalLinkDraft,
} from '@pairbasket/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FormScroll } from '@/components/FormScroll';
import { DeviceForm, fieldsFromValues, valuesFromDevice, type FormValues } from '@/components/DeviceForm';
import { readable } from '@/components/Layout';
import { Button, HeaderButton, ProtocolBadge, Section } from '@/components/ui';
import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { SERVER_BEHIND_NOTE, serverKeepsLinks } from '@/lib/links';
import { useSyncStatus, useVault } from '@/vault';

/** Editing a saved device: its details and its codes. Needs the server. */
export default function EditDeviceScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshot, updateDevice, mode } = useVault();
  const { serverFeatures } = useSyncStatus();
  const serverBehind = serverKeepsLinks(mode, serverFeatures) === false;
  const device = snapshot.devices.find((d) => d.id === id);
  const [values, setValues] = useState<FormValues | null>(device ? valuesFromDevice(device) : null);
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  // Its link to Home Assistant, and the ids from other systems to forget: changed only when Save is pressed.
  const [link, setLink] = useState<ExternalLinkDraft>(KEEP_LINK);
  const [forgotten, setForgotten] = useState<string[]>([]);

  if (!device || !values) {
    return (
      <View style={styles.missing}>
        <Text style={{ color: colors.textMuted }}>This device isn’t in PairBasket anymore.</Text>
      </View>
    );
  }

  const kept = device.codes.filter((c) => !removed.has(c.id));

  const haId = externalIdFor(device, HOME_ASSISTANT_SOURCE);
  const others = device.external.filter((e) => e.source !== HOME_ASSISTANT_SOURCE);
  const linkName = haId ? `Home Assistant · ${haId}` : 'Not linked to Home Assistant';
  const typed = link.kind === 'link' ? link.text.trim() : '';
  const parsed = typed ? parseHomeAssistantDeviceId(typed) : null;
  const linkFooter =
    link.kind === 'forget'
      ? 'Forgotten when you save.'
      : link.kind === 'link'
        ? typed && !parsed
          ? 'That isn’t a Home Assistant device’s address or id.'
          : parsed
            ? `Linked to Home Assistant device ${parsed} when you save.`
            : 'In Home Assistant, open the device and copy its page’s address.'
        : haId
          ? 'Home Assistant can open this device’s codes in PairBasket.'
          : 'Link it to its Home Assistant device, so Home Assistant can open its codes here.';
  const footer = [
    linkFooter,
    forgotten.length ? 'Ids you forget go when you save.' : '',
    serverBehind ? SERVER_BEHIND_NOTE : '',
  ]
    .filter(Boolean)
    .join(' ');

  const save = async () => {
    let linkChange: ReturnType<typeof externalLinkChange>;
    try {
      linkChange = externalLinkChange(link, forgotten);
    } catch (err) {
      Alert.alert('Couldn’t save', (err as Error).message);
      return;
    }
    setSaving(true);
    try {
      await updateDevice(device.id, {
        ...fieldsFromValues(values),
        ...(removed.size ? { codes: kept.map((c) => ({ id: c.id })) } : {}),
        ...linkChange,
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
        <Section title="Linked to" footer={footer}>
          {link.kind === 'link' ? (
            <View style={styles.code}>
              <TextInput
                style={styles.linkInput}
                value={link.text}
                onChangeText={(text) => setLink({ kind: 'link', text })}
                placeholder="Home Assistant device page or id"
                placeholderTextColor={colors.textFaint}
                accessibilityLabel="Home Assistant device"
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
              />
              <Pressable accessibilityRole="button" onPress={() => setLink(KEEP_LINK)} hitSlop={8}>
                <Text style={styles.action}>Cancel</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.code}>
              <Text
                style={[styles.codeText, link.kind === 'forget' && styles.forgotten, !haId && styles.none]}
                numberOfLines={1}>
                {linkName}
              </Text>
              {link.kind === 'forget' ? (
                <Pressable accessibilityRole="button" onPress={() => setLink(KEEP_LINK)} hitSlop={8}>
                  <Text style={styles.action}>Undo</Text>
                </Pressable>
              ) : (
                <>
                  <Pressable accessibilityRole="button" onPress={() => setLink({ kind: 'link', text: '' })} hitSlop={8}>
                    <Text style={styles.action}>{haId ? 'Change' : 'Link'}</Text>
                  </Pressable>
                  {haId ? (
                    <Pressable accessibilityRole="button" onPress={() => setLink({ kind: 'forget' })} hitSlop={8}>
                      <Text style={styles.remove}>Forget</Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>
          )}
          {others.map((e) => {
            const gone = forgotten.includes(e.source);
            return (
              <View key={e.source} style={[styles.code, styles.dividerAbove]}>
                <Text style={[styles.codeText, gone && styles.forgotten]} numberOfLines={1}>
                  {`${e.id} · ${externalSourceLabel(e.source)}`}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${gone ? 'Keep' : 'Forget'} its id from ${externalSourceLabel(e.source)}`}
                  onPress={() =>
                    setForgotten((prev) => (gone ? prev.filter((s) => s !== e.source) : [...prev, e.source]))
                  }
                  hitSlop={8}>
                  <Text style={gone ? styles.action : styles.remove}>{gone ? 'Undo' : 'Forget'}</Text>
                </Pressable>
              </View>
            );
          })}
        </Section>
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
    dividerAbove: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    codeText: { flex: 1, fontFamily: fonts.mono, fontSize: 15, color: colors.text },
    remove: { color: colors.red, fontSize: 15 },
    forgotten: { color: colors.textMuted, textDecorationLine: 'line-through' },
    none: { fontFamily: undefined, color: colors.textMuted },
    linkInput: { flex: 1, fontSize: 15, color: colors.text, paddingVertical: 12 },
    missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  });
