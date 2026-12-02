import type { Device } from '@pairbasket/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { PickerSheet } from '@/components/PickerSheet';
import { HeaderButton, Row, Section } from '@/components/ui';
import type { BulkUpdateInput } from '@/lib/api';
import { endSelection, idsFromParam } from '@/lib/selection';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

/** Every field starts here; only fields moved off it are sent. */
const UNCHANGED = '__unchanged__';
const KEEP = { value: UNCHANGED, label: 'Keep unchanged' };

const STATUS_LABELS: Record<Device['status'], string> = {
  active: 'Active',
  storage: 'In storage',
  retired: 'Retired',
};

/** The web app's Bulk edit: area, category, status, or tags added to several devices at once. */
export default function BulkEditScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { ids: idsParam } = useLocalSearchParams<{ ids: string }>();
  const { snapshot, online, bulkUpdate, createArea, createCategory } = useVault();
  const ids = idsFromParam(idsParam);
  const count = snapshot.devices.filter((d) => ids.includes(d.id)).length;

  const [areaId, setAreaId] = useState<string | null>(UNCHANGED);
  const [categoryId, setCategoryId] = useState<string | null>(UNCHANGED);
  const [status, setStatus] = useState<string>(UNCHANGED);
  const [tags, setTags] = useState('');
  const [picker, setPicker] = useState<'area' | 'category' | 'status' | null>(null);
  const [saving, setSaving] = useState(false);

  const addTags = [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))];
  const changes: BulkUpdateInput = {
    ...(areaId !== UNCHANGED ? { areaId } : {}),
    ...(categoryId !== UNCHANGED ? { categoryId } : {}),
    ...(status !== UNCHANGED ? { status: status as Device['status'] } : {}),
    ...(addTags.length ? { addTags } : {}),
  };
  const changed = Object.keys(changes).length > 0;

  const label = (value: string | null, list: { id: string; name: string }[]) =>
    value === UNCHANGED ? 'Keep unchanged' : value === null ? 'None' : (list.find((x) => x.id === value)?.name ?? '—');

  const apply = async () => {
    if (!changed) {
      Alert.alert('Nothing to change', 'Choose an area, category or status, or add a tag.');
      return;
    }
    setSaving(true);
    try {
      await bulkUpdate(ids, changes);
      endSelection();
      router.back();
    } catch (err) {
      Alert.alert('Couldn’t save', err instanceof Error ? err.message : 'Try again when you’re online.');
      setSaving(false);
    }
  };

  const canCreate = online !== false;

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTitleAlign: 'center',
          title: `Edit ${count} ${count === 1 ? 'device' : 'devices'}`,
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
              <HeaderButton onPress={() => void apply()} disabled={!changed}>
                <Text style={[styles.action, { fontWeight: '600' }, !changed && { color: colors.textFaint }]}>
                  Save
                </Text>
              </HeaderButton>
            ),
        }}
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Section footer="Only what you change is saved. Everything else stays as it is on each device.">
            <Row label="Area" value={label(areaId, snapshot.areas)} onPress={() => setPicker('area')} />
            <Row
              label="Category"
              value={label(categoryId, snapshot.categories)}
              onPress={() => setPicker('category')}
            />
            <Row
              label="Status"
              value={status === UNCHANGED ? 'Keep unchanged' : STATUS_LABELS[status as Device['status']]}
              onPress={() => setPicker('status')}
              last
            />
          </Section>
          <Section title="Add tags" footer="Separate tags with commas. They’re added; existing tags are kept.">
            <View style={styles.field}>
              <TextInput
                value={tags}
                onChangeText={setTags}
                placeholder="Thread, Apple Home"
                placeholderTextColor={colors.textFaint}
                autoCorrect={false}
                accessibilityLabel="Add tags"
                style={styles.input}
              />
            </View>
          </Section>
        </ScrollView>
      </KeyboardAvoidingView>

      <PickerSheet
        visible={picker === 'area'}
        title="Area"
        selected={areaId}
        options={[KEEP, { value: null, label: 'None' }, ...snapshot.areas.map((a) => ({ value: a.id, label: a.name }))]}
        onSelect={setAreaId}
        onClose={() => setPicker(null)}
        createLabel="New area"
        onCreate={canCreate ? async (name) => setAreaId(await createArea(name)) : undefined}
      />
      <PickerSheet
        visible={picker === 'category'}
        title="Category"
        selected={categoryId}
        options={[
          KEEP,
          { value: null, label: 'None' },
          ...snapshot.categories.map((c) => ({ value: c.id, label: c.name })),
        ]}
        onSelect={setCategoryId}
        onClose={() => setPicker(null)}
        createLabel="New category"
        onCreate={canCreate ? async (name) => setCategoryId(await createCategory(name)) : undefined}
      />
      <PickerSheet
        visible={picker === 'status'}
        title="Status"
        selected={status}
        options={[
          KEEP,
          ...(Object.keys(STATUS_LABELS) as Device['status'][]).map((s) => ({ value: s, label: STATUS_LABELS[s] })),
        ]}
        onSelect={(v) => setStatus(v ?? UNCHANGED)}
        onClose={() => setPicker(null)}
      />
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: 18, paddingBottom: 48 },
    action: { color: colors.accentText, fontSize: 17, paddingHorizontal: 4 },
    field: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14 },
    input: { fontSize: 16, color: colors.text, paddingVertical: 12 },
  });
