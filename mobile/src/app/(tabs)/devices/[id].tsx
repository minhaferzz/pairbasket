import { deviceTitle, getMissingFields, sanitizeFilename, type Device } from '@pairbasket/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, Ellipsis, EllipsisVertical, Pencil, QrCode, SquareText, Trash2 } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CodeTray } from '@/components/CodeTray';
import { DeviceLinks } from '@/components/DeviceLinks';
import { Columns, capped, useColumnsWidth } from '@/components/Layout';
import { LabelExport, type LabelExportHandle } from '@/components/LabelExport';
import { PickerSheet } from '@/components/PickerSheet';
import { StickerPhoto } from '@/components/StickerPhoto';
import { deliverPng } from '@/lib/exportLabel';
import { Chip, HeaderButton, ProtocolChip } from '@/components/ui';
import { technicalDetails } from '@/lib/technical';
import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

export default function DeviceScreen() {
  const styles = useStyles(makeStyles);
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshot } = useVault();
  const device = snapshot.devices.find((d) => d.id === id);
  if (!device) {
    return (
      <View style={styles.missing}>
        <Stack.Screen options={{ title: 'Not found' }} />
        <Text style={styles.muted}>This device isn’t saved anymore.</Text>
      </View>
    );
  }
  return <SavedDeviceView deviceId={device.id} />;
}

function SavedDeviceView({ deviceId }: { deviceId: string }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { snapshot, deleteDevice } = useVault();
  const [deleting, setDeleting] = useState(false);
  const [shown, setShown] = useState<Device['codes'][number] | null>(null);
  const [moreMenu, setMoreMenu] = useState(false);
  const exporter = useRef<LabelExportHandle>(null);
  const device = snapshot.devices.find((d) => d.id === deviceId)!;
  const area = snapshot.areas.find((a) => a.id === device.areaId);
  const category = snapshot.categories.find((c) => c.id === device.categoryId);
  const title = deviceTitle(device);
  const maker = [device.manufacturer, device.model].filter(Boolean).join(' · ');
  const missing = device.status === 'retired' ? [] : getMissingFields(device);
  const protocols = [...new Set(device.codes.map((c) => c.protocol))];
  const pageWidth = useColumnsWidth();

  const edit = () => {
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
    Alert.alert(`Move ${title} to Trash?`, 'You can restore it from Settings › Trash.', [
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
            Alert.alert('Couldn’t delete', err instanceof Error ? err.message : 'Try again.');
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
              <HeaderButton onPress={edit}>
                <Pencil size={17} color={colors.accentText} />
                <Text style={styles.headerAction}>Edit</Text>
              </HeaderButton>
              <HeaderButton accessibilityLabel="More" onPress={() => setMoreMenu(true)} disabled={deleting}>
                {Platform.OS === 'android' ? (
                  <EllipsisVertical size={20} color={colors.accentText} />
                ) : (
                  <Ellipsis size={22} color={colors.accentText} />
                )}
              </HeaderButton>
            </View>
          ),
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, capped(pageWidth)]}>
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

        {/* On a tablet, the codes on the left and the sticker photo and notes beside them. */}
        <Columns
          gap={GAP}
          left={
            <CodeTray
              codes={device.codes}
              onShow={setShown}
              below={(code) => <TechnicalDetails code={code} device={device} />}
            />
          }
          right={
            <>
              <StickerPhoto deviceId={device.id} title={title} />
              {device.locationDetail || device.notes ? (
                <View style={styles.notesCard}>
                  <Text style={styles.notesTitle}>Location & reset notes</Text>
                  {device.locationDetail ? <Text style={styles.notesText}>{device.locationDetail}</Text> : null}
                  {device.notes ? <Text style={[styles.notesText, styles.notesMuted]}>{device.notes}</Text> : null}
                </View>
              ) : null}
              {/* Its ids in other systems, such as its Home Assistant device. */}
              <DeviceLinks links={device.external} deviceName={title} />
            </>
          }
        />
      </ScrollView>
      {shown ? <LabelExport ref={exporter} code={shown} title={title} /> : null}
      <PickerSheet
        visible={moreMenu}
        title={title}
        selected={null}
        options={[
          {
            value: 'label',
            label: `${exportVerb} label card`,
            icon: <SquareText size={20} color={colors.textMuted} />,
          },
          ...(shown?.qrPayload
            ? [{ value: 'qr', label: `${exportVerb} QR code`, icon: <QrCode size={20} color={colors.textMuted} /> }]
            : []),
          { value: 'delete', label: 'Delete', destructive: true, icon: <Trash2 size={20} color={colors.red} /> },
        ]}
        onSelect={(v) => {
          // Let the sheet close before the share sheet or confirmation appears.
          if (v === 'delete') setTimeout(confirmDelete, 350);
          else if (v) setTimeout(() => void exportCode(v as 'label' | 'qr'), 350);
        }}
        onClose={() => setMoreMenu(false)}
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

/** The space between the page's parts (and between its two columns on a tablet). */
const GAP = 18;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, gap: GAP, paddingBottom: 40 },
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
    headerButtons: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    headerAction: { color: colors.accentText, fontSize: 17 },
    missing: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
  });
