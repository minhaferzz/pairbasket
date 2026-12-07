import { PROTOCOL_LABELS, deviceTitle, plural, type Device } from '@pairbasket/shared';
import { Stack, useRouter } from 'expo-router';
import {
  ArrowUpDown,
  ChevronDown,
  GalleryHorizontalEnd,
  Merge,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  BackHandler,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DeviceCard, cardFromDevice, type CardData } from '@/components/DeviceCard';
import { FilterSheet } from '@/components/FilterSheet';
import {
  NotificationsBellButton,
  NotificationsSheet,
  useIntegrationNotifications,
} from '@/components/NotificationsSheet';
import { capped, readable, useAndroidTablet } from '@/components/Layout';
import { PickerSheet } from '@/components/PickerSheet';
import { Button, HeaderButton } from '@/components/ui';
import {
  NO_CRITERIA,
  SORT_LABELS,
  UNASSIGNED,
  UNLINKED,
  activeFilterCount,
  externalSourceLabel,
  filterDevices,
  filterOptions,
  hasActiveFilters,
  sortDevices,
  type Criteria,
  type SortBy,
} from '@/lib/filters';
import { GRID_GAP, PAGE_WIDTH, gridColumns, toRows } from '@/lib/layout';
import { onIncompleteReview } from '@/lib/scanSeveral';
import { idsParam, onSelectionEnded } from '@/lib/selection';
import { type Colors, useStyles, useTheme } from '@/theme';
import { FirstRun } from '@/components/FirstRun';
import { useSyncStatus, useVault } from '@/vault';

type Item = { key: string; data: CardData; open: () => void; longPress?: () => void; selected?: boolean };
/** One line of the list: a single card on a phone, up to three side by side on a tablet. */
type Line = { key: string; items: Item[] };

/** The list's padding on each side, inside its width. */
const SIDE = 16;

export default function DevicesScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  // Cards side by side on a tablet: as many as fit the list's width (at most PAGE_WIDTH).
  const { width } = useWindowDimensions();
  const columns = gridColumns(Math.min(width, PAGE_WIDTH) - SIDE * 2);
  // With the rail on an Android tablet there's no tab bar below, so the screen runs to the
  // bottom edge: the list's end and the selection bar keep clear of the gesture handle.
  const rail = useAndroidTablet();
  const insets = useSafeAreaInsets();
  const bottomInset = rail ? insets.bottom : 0;
  const { snapshot, sync, bulkDelete, restoreDevices } = useVault();
  const { syncing, lastSyncError } = useSyncStatus();
  const [criteria, setCriteria] = useState<Criteria>(NO_CRITERIA);
  const [sortBy, setSortBy] = useState<SortBy>('updated');
  const [sheetOpen, setSheetOpen] = useState(false);
  // The spinner shows only for a pull. Background syncs (launch, return to the app) leave it
  // alone: on iOS, a refresh started from code under the large title can leave the list
  // stuck pulled down.
  const [pulling, setPulling] = useState(false);
  const pull = useCallback(async () => {
    setPulling(true);
    try {
      await sync();
    } finally {
      setPulling(false);
    }
  }, [sync]);
  const [sortOpen, setSortOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notifications = useIntegrationNotifications();
  // Selecting several devices: Select in the toolbar, or press and hold a device.
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const set = <K extends keyof Criteria>(key: K, value: Criteria[K]) => setCriteria((c) => ({ ...c, [key]: value }));

  const areaName = useMemo(() => new Map(snapshot.areas.map((a) => [a.id, a.name])), [snapshot.areas]);
  const categoryName = useMemo(() => new Map(snapshot.categories.map((c) => [c.id, c.name])), [snapshot.categories]);
  const names = useMemo(
    () => ({ areaName: (id: string) => areaName.get(id), categoryName: (id: string) => categoryName.get(id) }),
    [areaName, categoryName]
  );
  const options = useMemo(
    () =>
      filterOptions(snapshot.devices, {
        areas: snapshot.areas,
        categories: snapshot.categories,
        tags: snapshot.tags,
      }),
    [snapshot.devices, snapshot.areas, snapshot.categories, snapshot.tags]
  );

  const visible = useMemo(
    () => sortDevices(filterDevices(snapshot.devices, criteria, names), sortBy, names),
    [snapshot.devices, criteria, sortBy, names]
  );

  const stopSelecting = useCallback(() => {
    setSelecting(false);
    setSelectedIds(new Set());
  }, []);

  const toggle = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // A selection never outlives its visibility (as on the web): a device that a filter
  // or the search hides drops out, and doesn't come back selected when it reappears.
  useEffect(() => {
    // Pruning follows the list; it can't be computed during render without losing that rule.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedIds((prev) => {
      if (!prev.size) return prev;
      const shown = new Set(visible.map((d) => d.id));
      const next = new Set([...prev].filter((id) => shown.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visible]);

  const selected = useMemo(() => visible.filter((d) => selectedIds.has(d.id)), [visible, selectedIds]);

  // Bulk Edit and Merge end the selection when they save; Android's back button ends it too.
  useEffect(() => onSelectionEnded(stopSelecting), [stopSelecting]);
  // Review on the Scan tab (Scan several): show Incomplete, where the devices just saved wait
  // for names, with every other filter and the search cleared, as the web app does.
  useEffect(
    () =>
      onIncompleteReview(() => {
        stopSelecting();
        setCriteria({ ...NO_CRITERIA, incompleteOnly: true });
      }),
    [stopSelecting]
  );
  useEffect(() => {
    if (!selecting) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      stopSelecting();
      return true;
    });
    return () => sub.remove();
  }, [selecting, stopSelecting]);

  const toItem = (d: Device): Item => ({
    key: d.id,
    data: cardFromDevice(
      d,
      d.areaId ? (areaName.get(d.areaId) ?? null) : null,
      d.categoryId ? (categoryName.get(d.categoryId) ?? null) : null
    ),
    open: selecting ? () => toggle(d.id) : () => router.push({ pathname: '/devices/[id]', params: { id: d.id } }),
    longPress: () => {
      setSelecting(true);
      setSelectedIds((prev) => new Set(prev).add(d.id));
    },
    selected: selecting ? selectedIds.has(d.id) : undefined,
  });

  const sections = useMemo(() => {
    const out: { title: string | null; data: Item[] }[] = [];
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
    } else if (visible.length) {
      out.push({ title: null, data: visible.map(toItem) });
    }
    // No sections at all, so SectionList shows its empty state ("No devices yet" or "Nothing matches").
    // Each section's cards are cut into lines of `columns`, so a tablet fills rows across.
    return out.map((section) => ({
      title: section.title,
      data: toRows(section.data, columns).map((items): Line => ({ key: items.map((i) => i.key).join(' '), items })),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, sortBy, areaName, categoryName, selecting, selectedIds, columns]);

  const flipThrough = () => {
    const ids = visible.map((d) => d.id);
    if (!ids.length) return;
    const scope = [
      ...criteria.areaIds.map((id) => (id === UNASSIGNED ? 'Unassigned' : areaName.get(id))),
      ...criteria.categoryIds.map((id) => categoryName.get(id)),
      ...criteria.tagNames,
      ...criteria.protocols.map((p) => PROTOCOL_LABELS[p]),
      ...criteria.sources.map((src) => (src === UNLINKED ? 'Unlinked' : externalSourceLabel(src))),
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

  const undoDelete = async (ids: string[]) => {
    try {
      const { restored, conflicts } = await restoreDevices(ids);
      if (conflicts.length) {
        Alert.alert(
          `Restored ${restored.length} of ${plural(ids.length, 'device')}`,
          `${plural(conflicts.length, 'device')} stayed in Trash: another device now uses ${conflicts.length === 1 ? 'its pairing code' : 'their pairing codes'}. You can restore ${conflicts.length === 1 ? 'it' : 'them'} from Settings › Trash after editing that device.`
        );
      }
    } catch (err) {
      Alert.alert(
        'Couldn’t undo',
        `${err instanceof Error ? err.message : 'Try again.'} The devices are in Settings › Trash.`
      );
    }
  };

  const confirmDelete = () => {
    if (!selected.length) return;
    const ids = selected.map((d) => d.id);
    const names = selected.slice(0, 5).map((d) => `• ${deviceTitle(d)}`);
    const more = selected.length > names.length ? `\n…and ${selected.length - names.length} more` : '';
    Alert.alert(
      `Move ${plural(selected.length, 'device')} to Trash?`,
      `${names.join('\n')}${more}\n\nYou can restore them from Settings › Trash.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const moved = await bulkDelete(ids);
              stopSelecting();
              Alert.alert(`Moved ${plural(moved, 'device')} to Trash`, undefined, [
                { text: 'Undo', onPress: () => void undoDelete(ids) },
                { text: 'OK', style: 'cancel' },
              ]);
            } catch (err) {
              Alert.alert('Couldn’t delete', `${err instanceof Error ? err.message : 'Try again.'} Nothing was moved.`);
            }
          },
        },
      ]
    );
  };

  const openBulk = (pathname: '/bulk-edit' | '/merge') => {
    router.push({ pathname, params: { ids: idsParam(selected.map((d) => d.id)) } });
  };
  const filtering = hasActiveFilters(criteria);
  const activeCount = activeFilterCount(criteria);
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
          <SlidersHorizontal size={16} color={activeCount ? colors.accentText : colors.textSoft} />
          <Text style={[styles.filtersText, activeCount > 0 && { color: colors.accentText }]}>Filters</Text>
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
        <View style={{ flex: 1 }} />
        {visible.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint={selecting ? undefined : 'Select several devices to edit, merge or delete'}
            onPress={selecting ? stopSelecting : () => setSelecting(true)}
            hitSlop={8}
            style={({ pressed }) => [
              styles.filtersButton,
              selecting && styles.filtersButtonActive,
              pressed && { opacity: 0.75 },
            ]}>
            <Text style={[styles.filtersText, selecting && { color: colors.accentText }]}>
              {selecting ? 'Cancel' : 'Select'}
            </Text>
          </Pressable>
        ) : null}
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
      {lastSyncError && !syncing ? (
        <Text style={styles.offline} accessibilityLiveRegion="polite">
          {lastSyncError}
        </Text>
      ) : null}
    </View>
  );

  // Nothing saved yet: the welcome takes the screen, with no
  // search, filters or Flip through until there's something to use them on.
  const firstRun = snapshot.devices.length === 0;

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: firstRun
            ? undefined
            : {
                placeholder: 'Search name, area, code',
                onChangeText: (e) => set('search', e.nativeEvent.text),
                hideWhenScrolling: false,
                // Native search bar colors don't follow the app's theme on their own.
                headerIconColor: colors.accentText,
                textColor: colors.text,
                hintTextColor: colors.textMuted,
                tintColor: colors.accentText,
                barTintColor: colors.surfaceRaised,
              },
          headerRight: firstRun
            ? undefined
            : () => (
                <View style={styles.headerRight}>
                  <HeaderButton onPress={flipThrough}>
                    <GalleryHorizontalEnd size={18} color={colors.accentText} />
                    <Text style={styles.headerAction}>Flip through</Text>
                  </HeaderButton>
                  {notifications.items.length > 0 ? (
                    <NotificationsBellButton
                      count={notifications.items.length}
                      hasAttention={notifications.hasAttention}
                      onPress={() => setNotificationsOpen(true)}
                    />
                  ) : null}
                </View>
              ),
        }}
      />
      <SectionList
        contentInsetAdjustmentBehavior="automatic"
        sections={sections}
        keyExtractor={(item) => item.key}
        ListHeaderComponent={firstRun ? undefined : header}
        renderSectionHeader={({ section }) =>
          section.title ? <Text style={styles.sectionTitle}>{section.title}</Text> : null
        }
        renderItem={({ item: line }) =>
          columns === 1 ? (
            <DeviceCard
              data={line.items[0].data}
              onPress={line.items[0].open}
              onLongPress={line.items[0].longPress}
              selected={line.items[0].selected}
            />
          ) : (
            <View style={styles.line}>
              {line.items.map((item) => (
                <DeviceCard
                  key={item.key}
                  data={item.data}
                  onPress={item.open}
                  onLongPress={item.longPress}
                  selected={item.selected}
                  style={styles.cell}
                />
              ))}
              {/* A short last line keeps its cards the same width as the lines above. */}
              {Array.from({ length: columns - line.items.length }, (_, i) => (
                <View key={i} style={styles.cell} />
              ))}
            </View>
          )
        }
        ItemSeparatorComponent={() => <View style={{ height: GRID_GAP }} />}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={[styles.content, capped(PAGE_WIDTH), { paddingBottom: 32 + bottomInset }]}
        refreshControl={
          <RefreshControl refreshing={pulling} onRefresh={() => void pull()} tintColor={colors.textMuted} />
        }
        ListEmptyComponent={
          firstRun ? (
            <FirstRun />
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>Nothing matches</Text>
            </View>
          )
        }
      />
      {selecting ? (
        // In the layout below the list rather than floating over it, so it can't hide the last
        // device. The tab screen already ends above the tab bar, so no safe-area inset here:
        // that would add the home indicator's space a second time (except beside the rail).
        <View style={[styles.bar, { paddingBottom: bottomInset }]}>
          <View style={styles.barTop}>
            <Text style={styles.barCount} accessibilityLiveRegion="polite">
              {selected.length ? `${selected.length} selected` : 'Tap devices to select them'}
            </Text>
            <View style={styles.barLinks}>
              {selected.length < visible.length ? (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => setSelectedIds(new Set(visible.map((d) => d.id)))}>
                  <Text style={styles.barLink}>Select all ({visible.length})</Text>
                </Pressable>
              ) : null}
              {selected.length ? (
                <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setSelectedIds(new Set())}>
                  <Text style={styles.barMuted}>Clear</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          <View style={styles.barActions}>
            <Button
              title="Edit"
              tone="primary"
              icon={<Pencil size={16} color={colors.onAccent} />}
              disabled={!selected.length}
              onPress={() => openBulk('/bulk-edit')}
              style={styles.barButton}
            />
            <Button
              title="Merge"
              icon={<Merge size={16} color={colors.text} />}
              disabled={selected.length < 2}
              onPress={() => openBulk('/merge')}
              style={styles.barButton}
            />
            <Button
              title="Delete"
              tone="destructive"
              icon={<Trash2 size={16} color={colors.red} />}
              disabled={!selected.length}
              onPress={confirmDelete}
              style={styles.barButton}
            />
          </View>
        </View>
      ) : null}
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
      <NotificationsSheet
        visible={notificationsOpen}
        items={notifications.items}
        onOpen={notifications.openItem}
        onClose={() => setNotificationsOpen(false)}
      />
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { paddingHorizontal: SIDE, paddingBottom: 32, gap: 0 },
    line: { flexDirection: 'row', gap: GRID_GAP },
    // Cards in a line share its width, and stretch to the tallest one's height.
    cell: { flex: 1, minWidth: 0 },
    header: { gap: 10, paddingTop: 8, paddingBottom: 8 },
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
    filtersButtonActive: { borderColor: colors.accentBorder, backgroundColor: colors.accentTint },
    filtersText: { color: colors.textSoft, fontSize: 15, fontWeight: '600' },
    badge: {
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      paddingHorizontal: 5,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { color: colors.onAccent, fontSize: 12, fontWeight: '700' },
    summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    summaryText: { color: colors.textMuted, fontSize: 13 },
    clearAll: { color: colors.accentText, fontSize: 14, fontWeight: '600' },
    offline: { color: colors.amber, fontSize: 13 },
    sectionTitle: { color: colors.textMuted, fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 8 },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    headerAction: { color: colors.accentText, fontSize: 16 },
    empty: { alignItems: 'center', gap: 16, paddingTop: 48 },
    emptyTitle: { color: colors.textMuted, fontSize: 16 },
    // Lighter than the cards, with a green top edge: the same lift as the web app's bar.
    bar: {
      backgroundColor: colors.surfaceRaised,
      borderTopWidth: 1,
      borderTopColor: colors.accentBorder,
      paddingHorizontal: 16,
      paddingTop: 12,
      gap: 12,
    },
    // The count on the left; Select all and Clear together on the right.
    // On a tablet the bar spans the screen, but what's in it stays a readable width, centred.
    barTop: {
      ...readable,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 16,
      minHeight: 24,
    },
    barLinks: { flexDirection: 'row', alignItems: 'center', gap: 20 },
    barCount: { color: colors.text, fontSize: 16, fontWeight: '600', flexShrink: 1 },
    barLink: { color: colors.accentText, fontSize: 15, fontWeight: '600' },
    barMuted: { color: colors.textMuted, fontSize: 15 },
    barActions: { ...readable, flexDirection: 'row', gap: 10, paddingBottom: 12 },
    barButton: { flex: 1 },
  });
