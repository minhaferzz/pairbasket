import {
  PROTOCOL_LABELS,
  hasProtocol,
  isIncomplete,
  matchesSearch,
  type Device,
  type Protocol,
} from '@mattervault/shared';

/** Matches the web app's sort choices (web/src/App.tsx). */
export type SortBy = 'updated' | 'name' | 'newest' | 'area';

export const SORT_LABELS: Record<SortBy, string> = {
  updated: 'Updated',
  name: 'Name',
  newest: 'Newest',
  area: 'Group by area',
};

/** Picks a device without an area in the Areas filter, as the web app does. */
export const UNASSIGNED = '__unassigned__';

export interface Criteria {
  search: string;
  areaIds: string[];
  categoryIds: string[];
  tagNames: string[];
  protocols: Protocol[];
  incompleteOnly: boolean;
  showRetired: boolean;
}

export const NO_CRITERIA: Criteria = {
  search: '',
  areaIds: [],
  categoryIds: [],
  tagNames: [],
  protocols: [],
  incompleteOnly: false,
  showRetired: false,
};

export function hasActiveFilters(c: Criteria): boolean {
  return (
    c.areaIds.length > 0 ||
    c.categoryIds.length > 0 ||
    c.tagNames.length > 0 ||
    c.protocols.length > 0 ||
    c.incompleteOnly ||
    c.showRetired
  );
}

interface Names {
  areaName: (id: string) => string | undefined;
  categoryName: (id: string) => string | undefined;
}

/** The same rules as the web app's device list: every filter narrows, values within one widen. */
export function filterDevices(devices: Device[], c: Criteria, names: Names): Device[] {
  return devices.filter((d) => {
    if (!c.showRetired && d.status === 'retired') return false;
    if (c.incompleteOnly && !isIncomplete(d)) return false;
    if (c.areaIds.length) {
      const unassigned = !d.areaId && c.areaIds.includes(UNASSIGNED);
      const inArea = !!d.areaId && c.areaIds.includes(d.areaId);
      if (!unassigned && !inArea) return false;
    }
    if (c.categoryIds.length && (!d.categoryId || !c.categoryIds.includes(d.categoryId))) return false;
    if (c.tagNames.length && !d.tags.some((t) => c.tagNames.includes(t.name))) return false;
    if (c.protocols.length && !c.protocols.some((p) => hasProtocol(d, p))) return false;
    if (c.search.trim()) {
      const ctx = {
        areaName: d.areaId ? names.areaName(d.areaId) : null,
        categoryName: d.categoryId ? names.categoryName(d.categoryId) : null,
      };
      if (!matchesSearch(d, c.search, ctx)) return false;
    }
    return true;
  });
}

const displayName = (d: Device) => (d.name || d.model || d.manufacturer || '').toLowerCase();

export function sortDevices(devices: Device[], sortBy: SortBy, names: Names): Device[] {
  return [...devices].sort((a, b) => {
    if (sortBy === 'name') return displayName(a).localeCompare(displayName(b));
    if (sortBy === 'area') {
      // Devices with no area go last, then by name within each area.
      const ra = a.areaId ? (names.areaName(a.areaId) ?? '') : '￿';
      const rb = b.areaId ? (names.areaName(b.areaId) ?? '') : '￿';
      return ra.localeCompare(rb) || displayName(a).localeCompare(displayName(b));
    }
    if (sortBy === 'newest') return b.createdAt.localeCompare(a.createdAt);
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export interface Option {
  value: string;
  label: string;
  count: number;
}

/** The filter choices with how many devices each would show, as in the web app's menus. */
export function filterOptions(
  devices: Device[],
  lists: {
    areas: { id: string; name: string }[];
    categories: { id: string; name: string }[];
    tags: { name: string }[];
  },
) {
  const count = (pred: (d: Device) => boolean) => devices.filter(pred).length;
  const protocolCounts = new Map<Protocol, number>();
  for (const d of devices) {
    for (const p of new Set(d.codes.map((code) => code.protocol)))
      protocolCounts.set(p, (protocolCounts.get(p) ?? 0) + 1);
  }
  return {
    areas: [
      { value: UNASSIGNED, label: 'Unassigned', count: count((d) => !d.areaId) },
      ...lists.areas.map((a) => ({ value: a.id, label: a.name, count: count((d) => d.areaId === a.id) })),
    ] as Option[],
    categories: lists.categories.map((c) => ({
      value: c.id,
      label: c.name,
      count: count((d) => d.categoryId === c.id),
    })) as Option[],
    tags: lists.tags.map((t) => ({
      value: t.name,
      label: t.name,
      count: count((d) => d.tags.some((x) => x.name === t.name)),
    })) as Option[],
    protocols: (['matter', 'homekit', 'zwave'] as Protocol[])
      .filter((p) => protocolCounts.has(p))
      .map((p) => ({ value: p, label: PROTOCOL_LABELS[p], count: protocolCounts.get(p)! })),
    incomplete: count(isIncomplete),
    retired: count((d) => d.status === 'retired'),
  };
}
