import { PROTOCOL_LABELS, hasProtocol, matchesSearch, type Device, type Protocol } from '@mattervault/shared';
import { Stack, useRouter } from 'expo-router';
import { GalleryHorizontalEnd } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';

import { DeviceCard, cardFromDevice, type CardData } from '@/components/DeviceCard';
import { PickerSheet } from '@/components/PickerSheet';
import { Button } from '@/components/ui';
import type { PendingDevice } from '@/lib/sync';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

type Item = { key: string; data: CardData; open: () => void };

function timeLabel(iso: string | null): string {
  if (!iso) return 'never';
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function DevicesScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { snapshot, queue, online, syncing, sync, lastSyncError } = useVault();
  const [search, setSearch] = useState('');
  const [areaId, setAreaId] = useState<string | null>(null);
  const [protocol, setProtocol] = useState<Protocol | null>(null);
  const [grouped, setGrouped] = useState(false);
  const [picker, setPicker] = useState<'area' | 'protocol' | null>(null);

  const areaName = useMemo(() => new Map(snapshot.areas.map((a) => [a.id, a.name])), [snapshot.areas]);
  const categoryName = useMemo(
    () => new Map(snapshot.categories.map((c) => [c.id, c.name])),
    [snapshot.categories]
  );

  const visible = useMemo(
    () =>
      snapshot.devices.filter((d) => {
        if (d.status === 'retired') return false;
        if (areaId && (areaId === '__none__' ? d.areaId : d.areaId !== areaId)) return false;
        if (protocol && !hasProtocol(d, protocol)) return false;
        if (search.trim()) {
          const ctx = {
            areaName: d.areaId ? areaName.get(d.areaId) : null,
            categoryName: d.categoryId ? categoryName.get(d.categoryId) : null,
          };
          if (!matchesSearch(d, search, ctx)) return false;
        }
        return true;
      }),
    [snapshot.devices, areaId, protocol, search, areaName, categoryName]
  );

  const toItem = (d: Device): Item => ({
    key: d.id,
    data: cardFromDevice(
      d,
      d.areaId ? (areaName.get(d.areaId) ?? null) : null,
      d.categoryId ? (categoryName.get(d.categoryId) ?? null) : null
    ),
    open: () => router.push({ pathname: '/devices/[id]', params: { id: d.id } }),
  });

  const pendingItem = (q: PendingDevice): Item => ({
    key: q.localId,
    data: {
      title: q.input.name?.trim() || q.codes[0]?.manualCode || 'New device',
      subtitle: null,
      areaName: q.input.areaId ? (areaName.get(q.input.areaId) ?? null) : null,
      categoryName: null,
      missing: null,
      codes: q.codes,
      pendingNote: q.state === 'waiting' ? 'Waiting to sync' : q.state === 'duplicate' ? 'Already saved' : 'Not saved',
    },
    open: () => router.push({ pathname: '/devices/[id]', params: { id: q.localId } }),
  });

  const sections = useMemo(() => {
    const out: { title: string | null; data: Item[] }[] = [];
    if (queue.length) out.push({ title: 'Waiting to sync', data: queue.map(pendingItem) });
    if (grouped) {
      const groups = new Map<string, { title: string; data: Item[] }>();
      for (const d of visible) {
        const key = d.areaId ?? '__none__';
        const title = d.areaId ? (areaName.get(d.areaId) ?? 'Unknown area') : 'No area';
        if (!groups.has(key)) groups.set(key, { title, data: [] });
        groups.get(key)!.data.push(toItem(d));
      }
      out.push(
        ...[...groups.entries()]
          .sort(([a, x], [b, y]) => (a === '__none__' ? 1 : b === '__none__' ? -1 : x.title.localeCompare(y.title)))
          .map(([, g]) => g)
      );
    } else {
      out.push({ title: queue.length ? 'In your vault' : null, data: visible.map(toItem) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, queue, grouped, areaName, categoryName]);

  const flipThrough = () => {
    const ids = visible.map((d) => d.id);
    if (!ids.length) return;
    const scope = [
      areaId ? (areaId === '__none__' ? 'No area' : areaName.get(areaId)) : null,
      protocol ? PROTOCOL_LABELS[protocol] : null,
      search.trim() ? `“${search.trim()}”` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    router.push({ pathname: '/flip', params: { ids: ids.join(','), scope: scope || 'All devices', protocol: protocol ?? '' } });
  };

  const offline = online === false;
  const header = (
    <View style={styles.header}>
      <View style={styles.filters}>
        <FilterChip
          label={areaId ? (areaId === '__none__' ? 'No area' : (areaName.get(areaId) ?? 'Area')) : 'Areas'}
          active={!!areaId}
          onPress={() => setPicker('area')}
        />
        <FilterChip
          label={protocol ? PROTOCOL_LABELS[protocol] : 'Protocols'}
          active={!!protocol}
          onPress={() => setPicker('protocol')}
        />
        <FilterChip label="Group by area" active={grouped} onPress={() => setGrouped((g) => !g)} toggle />
      </View>
      {offline ? (
        <Text style={styles.offline} accessibilityLiveRegion="polite">
          Offline · showing your copy from {timeLabel(snapshot.syncedAt)}
        </Text>
      ) : lastSyncError && !syncing ? (
        <Text style={styles.offline}>{lastSyncError}</Text>
      ) : null}
    </View>
  );

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: 'Search name, area, code',
            onChangeText: (e) => setSearch(e.nativeEvent.text),
            hideWhenScrolling: false,
          },
          headerRight: () => (
            <Pressable accessibilityRole="button" onPress={flipThrough} hitSlop={8} style={styles.headerButton}>
              <GalleryHorizontalEnd size={18} color={colors.blueText} />
              <Text style={styles.headerAction}>Flip through</Text>
            </Pressable>
          ),
        }}
      />
      <SectionList
        contentInsetAdjustmentBehavior="automatic"
        sections={sections}
        keyExtractor={(item) => item.key}
        ListHeaderComponent={header}
        renderSectionHeader={({ section }) =>
          section.title ? <Text style={styles.sectionTitle}>{section.title}</Text> : null
        }
        renderItem={({ item }) => <DeviceCard data={item.data} onPress={item.open} />}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={syncing} onRefresh={() => void sync()} tintColor={colors.textMuted} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{snapshot.devices.length ? 'Nothing matches' : 'No devices yet'}</Text>
            {snapshot.devices.length ? null : (
              <Button title="Scan your first code" tone="primary" onPress={() => router.push('/scan')} />
            )}
          </View>
        }
      />
      <PickerSheet
        visible={picker === 'area'}
        title="Area"
        selected={areaId}
        options={[
          { value: null, label: 'All areas' },
          ...snapshot.areas.map((a) => ({ value: a.id, label: a.name })),
          { value: '__none__', label: 'No area' },
        ]}
        onSelect={setAreaId}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'protocol'}
        title="Protocol"
        selected={protocol}
        options={[
          { value: null, label: 'All protocols' },
          ...(['matter', 'homekit', 'zwave'] as const).map((p) => ({ value: p, label: PROTOCOL_LABELS[p] })),
        ]}
        onSelect={(v) => setProtocol(v as Protocol | null)}
        onClose={() => setPicker(null)}
      />
    </>
  );
}

function FilterChip({ label, active, onPress, toggle }: { label: string; active: boolean; onPress: () => void; toggle?: boolean }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={toggle ? { selected: active } : undefined}
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && { color: colors.blueText, fontWeight: '600' }]}>
        {label}
        {toggle ? '' : ' ▾'}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 32, gap: 0 },
  header: { gap: 10, paddingTop: 4, paddingBottom: 12 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  chipActive: { borderColor: '#3b82f6', backgroundColor: colors.blueTint },
  chipText: { color: colors.textSoft, fontSize: 14 },
  offline: { color: colors.amber, fontSize: 13 },
  sectionTitle: { color: colors.textMuted, fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 8 },
  headerButton: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerAction: { color: colors.blueText, fontSize: 16 },
  empty: { alignItems: 'center', gap: 16, paddingTop: 48 },
  emptyTitle: { color: colors.textMuted, fontSize: 16 },
});
