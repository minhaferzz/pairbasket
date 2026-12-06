import {
  NO_CRITERIA,
  PROTOCOL_LABELS,
  UNASSIGNED,
  UNLINKED,
  activeFilterCount,
  externalSourceLabel,
  filterDevices,
  filterOptions,
  hasActiveFilters,
  sortDevices,
  type Area,
  type Category,
  type Criteria,
  type Device,
  type NameLookup,
  type SortBy,
  type Tag,
} from '@pairbasket/shared';
import { useCallback, useMemo, useState } from 'react';

export interface AreaGroup {
  key: string;
  name: string;
  devices: Device[];
}

/**
 * The device list's search, filters and sort, as one Criteria (the shape the shared rules and
 * the Filters sheet use), with what the screen shows from them: the devices that match, sorted,
 * the choices with their counts, and the devices grouped by area.
 */
export function useDeviceFilters({
  devices,
  areas,
  categories,
  tags,
  connectedSources,
}: {
  devices: Device[];
  areas: Area[];
  categories: Category[];
  tags: Tag[];
  connectedSources?: readonly string[];
}) {
  const [criteria, setCriteria] = useState<Criteria>(NO_CRITERIA);
  const [sortBy, setSortBy] = useState<SortBy>('updated');

  const areaMap = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const names = useMemo<NameLookup>(
    () => ({ areaName: (id) => areaMap.get(id)?.name, categoryName: (id) => catMap.get(id)?.name }),
    [areaMap, catMap]
  );

  const choices = useMemo(
    () => filterOptions(devices, { areas, categories, tags, connectedSources }),
    [devices, areas, categories, tags, connectedSources]
  );
  const filtered = useMemo(
    () => sortDevices(filterDevices(devices, criteria, names), sortBy, names),
    [devices, criteria, names, sortBy]
  );

  /** The matching devices by area, A to Z, with Unassigned last. */
  const groups = useMemo<AreaGroup[]>(() => {
    const byKey = new Map<string, AreaGroup>();
    for (const d of filtered) {
      const key = d.areaId ?? UNASSIGNED;
      const group = byKey.get(key);
      if (group) group.devices.push(d);
      else
        byKey.set(key, {
          key,
          name: d.areaId ? (areaMap.get(d.areaId)?.name ?? 'Unknown area') : 'Unassigned',
          devices: [d],
        });
    }
    return [...byKey.values()].sort((a, b) =>
      a.key === UNASSIGNED ? 1 : b.key === UNASSIGNED ? -1 : a.name.localeCompare(b.name)
    );
  }, [filtered, areaMap]);

  /** Changes some of the criteria, keeping the rest. */
  const update = useCallback((change: Partial<Criteria>) => setCriteria((c) => ({ ...c, ...change })), []);
  /** Every filter off; the search stays. */
  const clearFilters = useCallback(() => setCriteria((c) => ({ ...NO_CRITERIA, search: c.search })), []);
  /** The Filters sheet's choices, which don't include the search. */
  const applyFilters = useCallback((c: Criteria) => setCriteria((prev) => ({ ...c, search: prev.search })), []);
  const countFor = useCallback((c: Criteria) => filterDevices(devices, c, names).length, [devices, names]);

  /** The filters in words, for Flip through's title: "Office · Lights · “lamp”", or "All devices". */
  const scope = useMemo(() => {
    const parts = [
      ...criteria.areaIds.map((id) => (id === UNASSIGNED ? 'Unassigned' : (areaMap.get(id)?.name ?? id))),
      ...criteria.categoryIds.map((id) => catMap.get(id)?.name ?? id),
      ...criteria.tagNames,
      ...criteria.protocols.map((p) => PROTOCOL_LABELS[p] ?? p),
      ...criteria.sources.map((s) => (s === UNLINKED ? 'Unlinked' : externalSourceLabel(s))),
      ...(criteria.incompleteOnly ? ['Incomplete'] : []),
      ...(criteria.search.trim() ? [`“${criteria.search.trim()}”`] : []),
    ];
    return parts.length ? parts.join(' · ') : 'All devices';
  }, [criteria, areaMap, catMap]);

  return {
    criteria,
    update,
    clearFilters,
    applyFilters,
    sortBy,
    setSortBy,
    areaMap,
    catMap,
    choices,
    filtered,
    groups,
    countFor,
    scope,
    /** Any filter on, besides the search. */
    active: hasActiveFilters(criteria),
    activeCount: activeFilterCount(criteria),
  };
}

export type DeviceFilters = ReturnType<typeof useDeviceFilters>;
