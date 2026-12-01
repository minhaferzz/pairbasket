import { PROTOCOL_LABELS, type Device } from '@mattervault/shared';
import { Stack, useRouter } from 'expo-router';
import { AlertCircle, ChevronDown, GalleryHorizontalEnd } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';

import { DeviceCard, cardFromDevice, type CardData } from '@/components/DeviceCard';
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
  type Option,
  type SortBy,
} from '@/lib/filters';
import type { PendingDevice } from '@/lib/sync';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

type Item = { key: string; data: CardData; open: () => void };
type Picker = 'areas' | 'categories' | 'tags' | 'protocols' | 'sort';

function timeLabel(iso: string | null): string {
  if (!iso) return 'never';
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** A filter chip's label: its name, the one value picked, or how many are picked. */
function chipLabel(name: string, picked: string[], options: Option[]): string {
  if (!picked.length) return name;
  if (picked.length === 1) return options.find((o) => o.value === picked[0])?.label ?? name;
  return `${name} · ${picked.length}`;
}

export default function DevicesScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { snapshot, queue, online, syncing, sync, lastSyncError } = useVault();
  const [criteria, setCriteria] = useState<Criteria>(NO_CRITERIA);
  const [sortBy, setSortBy] = useState<SortBy>('updated');
  const [picker, setPicker] = useState<Picker | null>(null);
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
  const header = (
    <View style={styles.header}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        {options.incomplete > 0 ? (
          <FilterChip
            label={`Incomplete (${options.incomplete})`}
            active={criteria.incompleteOnly}
            tone="warning"
            icon={<AlertCircle size={15} color={colors.amber} />}
            onPress={() => set('incompleteOnly', !criteria.incompleteOnly)}
          />
        ) : null}
        <FilterChip
          label={chipLabel('Areas', criteria.areaIds, options.areas)}
          active={criteria.areaIds.length > 0}
          menu
          onPress={() => setPicker('areas')}
        />
        <FilterChip
          label={chipLabel('Categories', criteria.categoryIds, options.categories)}
          active={criteria.categoryIds.length > 0}
          menu
          onPress={() => setPicker('categories')}
        />
        {options.tags.length ? (
          <FilterChip
            label={chipLabel('Tags', criteria.tagNames, options.tags)}
            active={criteria.tagNames.length > 0}
            menu
            onPress={() => setPicker('tags')}
          />
        ) : null}
        {options.protocols.length > 1 || criteria.protocols.length ? (
          <FilterChip
            label={chipLabel('Protocols', criteria.protocols, options.protocols)}
            active={criteria.protocols.length > 0}
            menu
            onPress={() => setPicker('protocols')}
          />
        ) : null}
        {options.retired > 0 ? (
          <FilterChip
            label={`Retired (${options.retired})`}
            active={criteria.showRetired}
            onPress={() => set('showRetired', !criteria.showRetired)}
          />
        ) : null}
        <FilterChip label={`Sort: ${SORT_LABELS[sortBy]}`} active={false} menu onPress={() => setPicker('sort')} />
      </ScrollView>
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

  const multi = (key: 'areaIds' | 'categoryIds' | 'tagNames' | 'protocols') => ({
    values: criteria[key] as string[],
    onChange: (values: string[]) => set(key, values as Criteria[typeof key]),
  });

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
      <PickerSheet
        visible={picker === 'areas'}
        title="Areas"
        selected={null}
        options={options.areas}
        multiple={multi('areaIds')}
        onSelect={() => undefined}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'categories'}
        title="Categories"
        selected={null}
        options={options.categories}
        multiple={multi('categoryIds')}
        onSelect={() => undefined}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'tags'}
        title="Tags"
        selected={null}
        options={options.tags}
        multiple={multi('tagNames')}
        onSelect={() => undefined}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'protocols'}
        title="Protocols"
        selected={null}
        options={options.protocols}
        multiple={multi('protocols')}
        onSelect={() => undefined}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'sort'}
        title="Sort"
        selected={sortBy}
        options={(Object.keys(SORT_LABELS) as SortBy[]).map((s) => ({ value: s, label: SORT_LABELS[s] }))}
        onSelect={(v) => setSortBy((v ?? 'updated') as SortBy)}
        onClose={() => setPicker(null)}
      />
    </>
  );
}

function FilterChip({
  label,
  active,
  onPress,
  menu,
  tone,
  icon,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  /** Opens a menu (shows a chevron) rather than switching on and off. */
  menu?: boolean;
  tone?: 'warning';
  icon?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const activeStyle = tone === 'warning' ? styles.chipWarning : styles.chipActive;
  const activeText = tone === 'warning' ? colors.amber : colors.blueText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={menu ? undefined : { selected: active }}
      onPress={onPress}
      style={[styles.chip, active && activeStyle]}>
      {icon}
      <Text style={[styles.chipText, active && { color: activeText, fontWeight: '600' }]}>{label}</Text>
      {menu ? <ChevronDown size={15} color={active ? activeText : colors.textMuted} /> : null}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { paddingHorizontal: 16, paddingBottom: 32, gap: 0 },
    header: { gap: 10, paddingTop: 4, paddingBottom: 12 },
    filters: { flexDirection: 'row', gap: 8, paddingRight: 16 },
    chip: {
      minHeight: 36,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    chipActive: { borderColor: colors.blueBorder, backgroundColor: colors.blueTint },
    chipWarning: { borderColor: colors.amber, backgroundColor: colors.amberTint },
    chipText: { color: colors.textSoft, fontSize: 14 },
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
