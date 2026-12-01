import { getMissingFields, type Device } from '@mattervault/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, Download, Ellipsis, EllipsisVertical, Pencil, Share } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CodeTray } from '@/components/CodeTray';
import { LabelExport, type LabelExportHandle } from '@/components/LabelExport';
import { PickerSheet } from '@/components/PickerSheet';
import { deliverPng, sanitizeFilename } from '@/lib/exportLabel';
import { Button, Chip, ProtocolChip } from '@/components/ui';
import type { PendingDevice } from '@/lib/sync';
import { technicalDetails } from '@/lib/technical';
import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

export default function DeviceScreen() {
  const styles = useStyles(makeStyles);
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshot, queue } = useVault();
  const pending = queue.find((q) => q.localId === id);
  if (pending) return <PendingDeviceView item={pending} />;
  const device = snapshot.devices.find((d) => d.id === id);
  if (!device) {
    return (
      <View style={styles.missing}>
        <Stack.Screen options={{ title: 'Not found' }} />
        <Text style={styles.muted}>This device isn’t in your vault anymore.</Text>
      </View>
    );
  }
  return <SavedDeviceView deviceId={device.id} />;
}

function SavedDeviceView({ deviceId }: { deviceId: string }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { snapshot, online, deleteDevice } = useVault();
  const [deleting, setDeleting] = useState(false);
  const [shown, setShown] = useState<Device['codes'][number] | null>(null);
  const [exportMenu, setExportMenu] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  const exporter = useRef<LabelExportHandle>(null);
  const device = snapshot.devices.find((d) => d.id === deviceId)!;
  const area = snapshot.areas.find((a) => a.id === device.areaId);
  const category = snapshot.categories.find((c) => c.id === device.categoryId);
  const title = device.name?.trim() || device.model || device.manufacturer || 'Unnamed device';
  const maker = [device.manufacturer, device.model].filter(Boolean).join(' · ');
  const missing = device.status === 'retired' ? [] : getMissingFields(device);
  const offline = online === false;
  const protocols = [...new Set(device.codes.map((c) => c.protocol))];

  const edit = () => {
    if (offline) {
      Alert.alert('You’re offline', 'Connect to your server to edit. Your codes are still here to view and copy.');
      return;
    }
    router.push({ pathname: '/edit/[id]', params: { id: device.id } });
  };

  // Download on Android, Share on iPhone: each platform's own way to keep a file.
  const exportVerb = Platform.OS === 'android' ? 'Download' : 'Share';
  const exportCode = async (what: 'label' | 'qr') => {
    try {
      const tmp = what === 'label' ? await exporter.current?.captureLabel() : await exporter.current?.captureQr();
      if (!tmp) return;
      const name = `${sanitizeFilename(title)}-${what === 'label' ? 'label' : 'qr'}.png`;
      const done = await deliverPng(tmp, name);
      if (done) Alert.alert('Downloaded', done);
    } catch (err) {
      // Closing the folder picker or the share sheet isn't an error worth reporting.
      const message = err instanceof Error ? err.message : '';
      if (!/cancel/i.test(message)) Alert.alert(`Couldn’t ${exportVerb.toLowerCase()}`, message || 'Try again.');
    }
  };

  const confirmDelete = () => {
    if (offline) {
      Alert.alert('You’re offline', 'Connect to your server to delete this device.');
      return;
    }
    Alert.alert(`Move ${title} to Trash?`, 'You can restore it from Settings › Trash in the web app.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setDeleting(true);
          try {
            await deleteDevice(device.id);
            router.back();
          } catch (err) {
            Alert.alert('Couldn’t delete', err instanceof Error ? err.message : 'Try again when you’re online.');
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={styles.headerButtons}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={exportVerb}
                onPress={() => setExportMenu(true)}
                hitSlop={8}
                style={styles.headerButton}>
                {Platform.OS === 'android' ? (
                  <Download size={20} color={colors.blueText} />
                ) : (
                  <Share size={20} color={colors.blueText} />
                )}
              </Pressable>
              <Pressable accessibilityRole="button" onPress={edit} hitSlop={8} style={styles.headerButton}>
                <Pencil size={17} color={offline ? colors.textFaint : colors.blueText} />
                <Text style={[styles.headerAction, offline && { color: colors.textFaint }]}>Edit</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="More"
                onPress={() => setMoreMenu(true)}
                hitSlop={8}
                disabled={deleting}
                style={styles.headerButton}>
                {Platform.OS === 'android' ? (
                  <EllipsisVertical size={20} color={colors.blueText} />
                ) : (
                  <Ellipsis size={22} color={colors.blueText} />
                )}
              </Pressable>
            </View>
          ),
        }}
      />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <View style={{ gap: 6 }}>
          <View style={styles.chips}>
            {protocols.map((p) => (
              <ProtocolChip key={p} protocol={p} />
            ))}
            {area ? <Chip label={area.name} tone="area" /> : null}
            {category ? <Chip label={category.name} /> : null}
            {missing.length ? <Chip label={`Missing ${missing.join(' · ')}`} tone="warning" /> : null}
            {device.tags.map((t) => (
              <Chip key={t.id} label={t.name} tone="tag" />
            ))}
          </View>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          {maker ? <Text style={styles.muted}>{maker}</Text> : null}
        </View>

        <CodeTray
          codes={device.codes}
          onShow={setShown}
          below={(code) => <TechnicalDetails code={code} device={device} />}
        />

        {device.locationDetail || device.notes ? (
          <View style={styles.notesCard}>
            <Text style={styles.notesTitle}>Location & reset notes</Text>
            {device.locationDetail ? <Text style={styles.notesText}>{device.locationDetail}</Text> : null}
            {device.notes ? <Text style={[styles.notesText, styles.notesMuted]}>{device.notes}</Text> : null}
          </View>
        ) : null}
      </ScrollView>
      {shown ? <LabelExport ref={exporter} code={shown} title={title} /> : null}
      <PickerSheet
        visible={moreMenu}
        title={title}
        selected={null}
        options={[{ value: 'delete', label: 'Delete', destructive: true }]}
        onSelect={(v) => {
          // Let the sheet close before the confirmation appears.
          if (v === 'delete') setTimeout(confirmDelete, 350);
        }}
        onClose={() => setMoreMenu(false)}
      />
      <PickerSheet
        visible={exportMenu}
        title={exportVerb}
        selected={null}
        options={[
          { value: 'label', label: 'Label card (PNG)' },
          ...(shown?.qrPayload ? [{ value: 'qr', label: 'QR code only (PNG)' }] : []),
        ]}
        onSelect={(v) => {
          if (v) setTimeout(() => void exportCode(v as 'label' | 'qr'), 350);
        }}
        onClose={() => setExportMenu(false)}
      />
    </>
  );
}

/** Collapsed by default, as on the web: pairing never needs these. */
function TechnicalDetails({ code, device }: { code: Device['codes'][number]; device: Device }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const rows = technicalDetails(code, device);
  if (!rows.length) return null;
  return (
    <View style={styles.techCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        style={styles.techHeader}>
        <Text style={styles.techTitle}>Technical details</Text>
        <ChevronDown
          size={22}
          color={colors.textMuted}
          style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}
          aria-hidden
        />
      </Pressable>
      {open
        ? rows.map((row) => (
            <View key={row.label} style={styles.techRow}>
              <View style={styles.techLine}>
                <Text style={styles.techLabel}>{row.label}</Text>
                <Text style={styles.techValue} selectable>
                  {row.value}
                </Text>
              </View>
              <Text style={styles.techHelp}>{row.help}</Text>
            </View>
          ))
        : null}
    </View>
  );
}

function PendingDeviceView({ item }: { item: PendingDevice }) {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { removeQueued, addQueuedToExisting, snapshot, online } = useVault();
  const [busy, setBusy] = useState(false);
  const existing = item.existingDeviceId ? snapshot.devices.find((d) => d.id === item.existingDeviceId) : null;
  const existingName = existing?.name?.trim() || existing?.model || 'a saved device';
  const title = item.input.name?.trim() || 'New device';

  const message =
    item.state === 'waiting'
      ? 'Saved on this phone. It goes to your vault the next time the server can be reached.'
      : item.state === 'duplicate'
        ? `Your vault already has this code, on ${existingName}.`
        : (item.message ?? 'The server didn’t accept this device.');

  const remove = () =>
    Alert.alert('Remove from the queue?', 'This device hasn’t been saved to your vault.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await removeQueued(item.localId);
          router.back();
        },
      },
    ]);

  const addToExisting = async () => {
    setBusy(true);
    try {
      const device = await addQueuedToExisting(item.localId);
      if (device)
        router.replace({
          pathname: '/devices/[id]',
          params: { id: device.id },
        });
      else router.back();
    } catch (err) {
      Alert.alert('Couldn’t add the codes', err instanceof Error ? err.message : 'Try again when you’re online.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <View style={{ gap: 6 }}>
          <View style={styles.chips}>
            <Chip
              label={
                item.state === 'waiting'
                  ? 'Waiting to sync'
                  : item.state === 'duplicate'
                    ? 'Already saved'
                    : 'Not saved'
              }
              tone="warning"
            />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          <Text style={styles.muted}>{message}</Text>
        </View>
        <CodeTray codes={item.codes} />
        {item.state === 'duplicate' && existing ? (
          <View style={{ gap: 8 }}>
            <Button
              title={`Open ${existingName}`}
              onPress={() =>
                router.replace({
                  pathname: '/devices/[id]',
                  params: { id: existing.id },
                })
              }
            />
            {item.codes.length > 1 ? (
              <Button
                title={`Add its other codes to ${existingName}`}
                busy={busy}
                disabled={online === false}
                onPress={() => void addToExisting()}
              />
            ) : null}
          </View>
        ) : null}
        <Button title="Remove from the queue" tone="destructive" onPress={remove} />
      </ScrollView>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: 18, paddingBottom: 40 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    title: { fontSize: 28, fontWeight: '700', color: colors.text },
    muted: { fontSize: 14, lineHeight: 20, color: colors.textMuted },
    notesCard: {
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 14,
      gap: 4,
    },
    notesTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
    notesText: { color: colors.textSoft, fontSize: 15, lineHeight: 21 },
    notesMuted: { color: colors.textMuted },
    techCard: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      overflow: 'hidden',
    },
    techHeader: {
      minHeight: 46,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    techTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
    techRow: { paddingHorizontal: 14, paddingBottom: 12, gap: 2 },
    techLine: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 12,
    },
    techLabel: { color: colors.text, fontSize: 14, fontWeight: '500' },
    techValue: {
      color: colors.text,
      fontSize: 14,
      fontFamily: fonts.mono,
      flexShrink: 1,
      textAlign: 'right',
    },
    techHelp: { color: colors.textMuted, fontSize: 12, lineHeight: 16 },
    notes: { color: colors.text, fontSize: 15, lineHeight: 21, padding: 14 },
    headerButtons: { flexDirection: 'row', alignItems: 'center', gap: 20 },
    headerButton: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    headerAction: { color: colors.blueText, fontSize: 17 },
    missing: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
  });
