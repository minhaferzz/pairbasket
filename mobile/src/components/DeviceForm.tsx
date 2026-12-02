import type { Device } from '@pairbasket/shared';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import type { DeviceFields } from '@/lib/api';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

import { PickerSheet } from './PickerSheet';
import { Row, Section } from './ui';

export interface FormValues {
  name: string;
  areaId: string | null;
  categoryId: string | null;
  locationDetail: string;
  manufacturer: string;
  model: string;
  serialNumber: string;
  status: Device['status'];
  notes: string;
  tags: string;
}

export function valuesFromDevice(d: Device): FormValues {
  return {
    name: d.name ?? '',
    areaId: d.areaId,
    categoryId: d.categoryId,
    locationDetail: d.locationDetail ?? '',
    manufacturer: d.manufacturer ?? '',
    model: d.model ?? '',
    serialNumber: d.serialNumber ?? '',
    status: d.status,
    notes: d.notes ?? '',
    tags: d.tags.map((t) => t.name).join(', '),
  };
}

export const EMPTY_VALUES: FormValues = {
  name: '',
  areaId: null,
  categoryId: null,
  locationDetail: '',
  manufacturer: '',
  model: '',
  serialNumber: '',
  status: 'active',
  notes: '',
  tags: '',
};

/** Blank text becomes null, the way the web app saves it. */
export function fieldsFromValues(v: FormValues): DeviceFields {
  const text = (s: string) => (s.trim() ? s.trim() : null);
  return {
    name: text(v.name),
    areaId: v.areaId,
    categoryId: v.categoryId,
    locationDetail: text(v.locationDetail),
    manufacturer: text(v.manufacturer),
    model: text(v.model),
    serialNumber: text(v.serialNumber),
    status: v.status,
    notes: text(v.notes),
    tagNames: v.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
  };
}

const STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'storage', label: 'In storage' },
  { value: 'retired', label: 'Retired' },
];

/** The device fields, shared by New device and Edit. */
export function DeviceForm({ values, onChange }: { values: FormValues; onChange: (v: FormValues) => void }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const { snapshot, createArea, createCategory } = useVault();
  const [picker, setPicker] = useState<'area' | 'category' | 'status' | null>(null);
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => onChange({ ...values, [key]: value });
  const area = snapshot.areas.find((a) => a.id === values.areaId);
  const category = snapshot.categories.find((c) => c.id === values.categoryId);

  return (
    <View style={{ gap: 20 }}>
      <Section>
        <Field label="Name" value={values.name} onChangeText={(t) => set('name', t)} placeholder="Living room lamp" />
        <Row label="Area" value={area?.name ?? 'None'} onPress={() => setPicker('area')} />
        <Row label="Category" value={category?.name ?? 'None'} onPress={() => setPicker('category')} />
        <Field
          label="Location"
          value={values.locationDetail}
          onChangeText={(t) => set('locationDetail', t)}
          placeholder="Desk by the window"
          last
        />
      </Section>
      <Section title="Device">
        <Field label="Manufacturer" value={values.manufacturer} onChangeText={(t) => set('manufacturer', t)} />
        <Field label="Model" value={values.model} onChangeText={(t) => set('model', t)} />
        <Field
          label="Serial number"
          value={values.serialNumber}
          onChangeText={(t) => set('serialNumber', t)}
          autoCapitalize="characters"
        />
        <Row
          label="Status"
          value={STATUS_OPTIONS.find((s) => s.value === values.status)?.label}
          onPress={() => setPicker('status')}
        />
        <Field
          label="Tags"
          value={values.tags}
          onChangeText={(t) => set('tags', t)}
          placeholder="Thread, Apple Home"
          last
        />
      </Section>
      <Section title="Notes" footer="Reset steps, where the box is, anything you’ll want later.">
        <TextInput
          value={values.notes}
          onChangeText={(t) => set('notes', t)}
          multiline
          placeholder="Hold the button for 10 seconds to reset"
          placeholderTextColor={colors.textFaint}
          style={styles.notes}
          accessibilityLabel="Notes"
        />
      </Section>

      <PickerSheet
        visible={picker === 'area'}
        title="Area"
        selected={values.areaId}
        options={[{ value: null, label: 'None' }, ...snapshot.areas.map((a) => ({ value: a.id, label: a.name }))]}
        onSelect={(v) => set('areaId', v)}
        onClose={() => setPicker(null)}
        createLabel="New area"
        onCreate={async (name) => set('areaId', await createArea(name))}
      />
      <PickerSheet
        visible={picker === 'category'}
        title="Category"
        selected={values.categoryId}
        options={[{ value: null, label: 'None' }, ...snapshot.categories.map((c) => ({ value: c.id, label: c.name }))]}
        onSelect={(v) => set('categoryId', v)}
        onClose={() => setPicker(null)}
        createLabel="New category"
        onCreate={async (name) => set('categoryId', await createCategory(name))}
      />
      <PickerSheet
        visible={picker === 'status'}
        title="Status"
        selected={values.status}
        options={STATUS_OPTIONS}
        onSelect={(v) => set('status', (v ?? 'active') as Device['status'])}
        onClose={() => setPicker(null)}
      />
    </View>
  );
}

function Field({ label, last, ...input }: TextInputProps & { label: string; last?: boolean }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.field, !last && styles.divider]}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.textFaint}
        style={styles.input}
        accessibilityLabel={label}
        autoCorrect={false}
        {...input}
      />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    field: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 12 },
    divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    label: { width: 110, fontSize: 16, color: colors.text },
    input: { flex: 1, fontSize: 16, color: colors.text, paddingVertical: 12, textAlign: 'right' },
    notes: { minHeight: 96, padding: 14, fontSize: 16, color: colors.text, textAlignVertical: 'top' },
  });
