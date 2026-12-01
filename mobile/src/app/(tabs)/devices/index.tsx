import { PROTOCOL_LABELS, type Device } from '@mattervault/shared';
import { Stack, useRouter } from 'expo-router';
import { ArrowUpDown, ChevronDown, GalleryHorizontalEnd, SlidersHorizontal } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';

import { DeviceCard, cardFromDevice, type CardData } from '@/components/DeviceCard';
import { FilterSheet } from '@/components/FilterSheet';
import { PickerSheet } from '@/components/PickerSheet';
import { Button } from '@/components/ui';
import {
  NO_CRITERIA,
  SORT_LABELS,
  UNASSIGNED,
  filterDevices,
  filterOptions,
  hasActiveFilters,
  sortDevices,
  type Criteria,
  type SortBy,
} from '@/lib/filters';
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
  const [criteria, setCriteria] = useState<Criteria>(NO_CRITERIA);
  const [sortBy, setSortBy] = useState<SortBy>('updated');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const set = <K extends keyof Criteria>(key: K, value: Criteria[K]) => setCriteria((c) => ({ ...c, [key]: value }));

  const areaName = useMemo(() => new Map(snapshot.areas.map((a) => [a.id, a.name])), [snapshot.areas]);
  const categoryName = useMemo(() => new Map(snapshot.categories.map((c) => [c.id, c.name])), [snapshot.categories]);
  const names = useMemo(
    () => ({ areaName: (id: string) => areaName.get(id), categoryName: (id: string) => categoryName.get(id) }),
    [areaName, categoryName],
  );
  const options = useMemo(
    () =>
      filterOptions(snapshot.devices, {
        areas: snapshot.areas,
        categories: snapshot.categories,
        tags: snapshot.tags,
      }),
    [snapshot.devices, snapshot.areas, snapshot.categories, snapshot.tags],
  );

  const visible = useMemo(
    () => sortDevices(filterDevices(snapshot.devices, criteria, names), sortBy, names),
    [snapshot.devices, criteria, sortBy, names],
  );

  const toItem = (d: Device): Item => ({
    key: d.id,
    data: cardFromDevice(
      d,
      d.areaId ? (areaName.get(d.areaId) ?? null) : null,
      d.categoryId ? (categoryName.get(d.categoryId) ?? null) : null,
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
    if (sortBy === 'area') {
      // Already sorted by area, then name: cut into one section per area.
      let current: { title: string; data: Item[] } | null = null;
      for (const d of visible) {
        const title = d.areaId ? (areaName.get(d.areaId) ?? 'Unknown area') : 'Unassigned';
        if (!current || current.title !== title) {
          current = { title, data: [] };
          out.push(current);
        }
        current.data.push(toItem(d));
      }
    } else {
      out.push({ title: queue.length ? 'In your vault' : null, data: visible.map(toItem) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, queue, sortBy, areaName, categoryName]);

  const flipThrough = () => {
    const ids = visible.map((d) => d.id);
    if (!ids.length) return;
    const scope = [
      ...criteria.areaIds.map((id) => (id === UNASSIGNED ? 'Unassigned' : areaName.get(id))),
      ...criteria.categoryIds.map((id) => categoryName.get(id)),
      ...criteria.tagNames,
      ...criteria.protocols.map((p) => PROTOCOL_LABELS[p]),
      criteria.incompleteOnly ? 'Incomplete' : null,
      criteria.search.trim() ? `“${criteria.search.trim()}”` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    router.push({
      pathname: '/flip',
      params: { ids: ids.join(','), scope: scope || 'All devices', protocol: criteria.protocols.join(',') },
    });
  };

  const offline = online === false;
  const filtering = hasActiveFilters(criteria);
  const activeCount =
    criteria.areaIds.length +
    criteria.categoryIds.length +
    criteria.tagNames.length +
    criteria.protocols.length +
    (criteria.incompleteOnly ? 1 : 0) +
    (criteria.showRetired ? 1 : 0);
  const header = (
    <View style={styles.header}>
      <View style={styles.toolbar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={activeCount ? `Filters, ${activeCount} on` : 'Filters'}
          onPress={() => setSheetOpen(true)}
          style={({ pressed }) => [
            styles.filtersButton,
            activeCount > 0 && styles.filtersButtonActive,
            pressed && { opacity: 0.75 },
          ]}>
          <SlidersHorizontal size={16} color={activeCount ? colors.blueText : colors.textSoft} />
          <Text style={[styles.filtersText, activeCount > 0 && { color: colors.blueText }]}>Filters</Text>
          {activeCount ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{activeCount}</Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Sort: ${SORT_LABELS[sortBy]}`}
          onPress={() => setSortOpen(true)}
          style={({ pressed }) => [styles.filtersButton, pressed && { opacity: 0.75 }]}>
          <ArrowUpDown size={16} color={colors.textSoft} />
          <Text style={styles.filtersText}>{SORT_LABELS[sortBy]}</Text>
          <ChevronDown size={15} color={colors.textMuted} />
        </Pressable>
      </View>
      {filtering ? (
        <View style={styles.summary}>
          <Text style={styles.summaryText}>
            {visible.length} of {snapshot.devices.length} devices
          </Text>
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setCriteria((c) => ({ ...NO_CRITERIA, search: c.search }))}>
            <Text style={styles.clearAll}>Clear all</Text>
          </Pressable>
        </View>
      ) : null}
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
            onChangeText: (e) => set('search', e.nativeEvent.text),
            hideWhenScrolling: false,
            // Native search bar colors don't follow the app's theme on their own.
            headerIconColor: colors.blueText,
            textColor: colors.text,
            hintTextColor: colors.textMuted,
            tintColor: colors.blueText,
            barTintColor: colors.surfaceRaised,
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
        refreshControl={
          <RefreshControl refreshing={syncing} onRefresh={() => void sync()} tintColor={colors.textMuted} />
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{snapshot.devices.length ? 'Nothing matches' : 'No devices yet'}</Text>
            {snapshot.devices.length ? null : (
              <Button title="Scan your first code" tone="primary" onPress={() => router.push('/scan')} />
            )}
          </View>
        }
      />
      {sheetOpen ? (
        <FilterSheet
          visible
          criteria={criteria}
          choices={options}
          countFor={(c) => filterDevices(snapshot.devices, c, names).length}
          onApply={setCriteria}
          onClose={() => setSheetOpen(false)}
        />
      ) : null}
      <PickerSheet
        visible={sortOpen}
        title="Sort by"
        selected={sortBy}
        options={(Object.keys(SORT_LABELS) as SortBy[]).map((s) => ({ value: s, label: SORT_LABELS[s] }))}
        onSelect={(v) => setSortBy((v ?? 'updated') as SortBy)}
        onClose={() => setSortOpen(false)}
      />
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { paddingHorizontal: 16, paddingBottom: 32, gap: 0 },
    header: { gap: 10, paddingTop: 4, paddingBottom: 12 },
    toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    filtersButton: {
      minHeight: 38,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    filtersButtonActive: { borderColor: colors.blueBorder, backgroundColor: colors.blueTint },
    filtersText: { color: colors.textSoft, fontSize: 15, fontWeight: '600' },
    badge: {
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      paddingHorizontal: 5,
      backgroundColor: colors.blue,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
    summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    summaryText: { color: colors.textMuted, fontSize: 13 },
    clearAll: { color: colors.blueText, fontSize: 14, fontWeight: '600' },
    offline: { color: colors.amber, fontSize: 13 },
    sectionTitle: { color: colors.textMuted, fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 8 },
    headerButton: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    headerAction: { color: colors.blueText, fontSize: 16 },
    empty: { alignItems: 'center', gap: 16, paddingTop: 48 },
    emptyTitle: { color: colors.textMuted, fontSize: 16 },
  });
