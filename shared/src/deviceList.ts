import { PROTOCOL_LABELS } from './codes.js';
import { hasProtocol, isIncomplete, matchesSearch } from './deviceFilters.js';
import { HOME_ASSISTANT_SOURCE, externalSourceLabel } from './homeAssistant.js';
import type { Device, Protocol } from './schemas.js';

/**
 * The device list's filters and sorts, shared by the web app and the mobile app so both
 * show the same devices for the same choices, and so a Filters sheet can preview how many
 * devices a draft would show with the exact rules the list uses.
 */

export type SortBy = 'updated' | 'name' | 'newest' | 'area';

export const SORT_LABELS: Readonly<Record<SortBy, string>> = {
  updated: 'Updated',
  name: 'Name',
  newest: 'Newest',
  area: 'Group by area',
};

/** Picks a device without an area in the Areas filter. */
export const UNASSIGNED = '__unassigned__';
/** Picks a device with no external integration links in the Linked filter. */
export const UNLINKED = '__unlinked__';

/**
 * What to call a device: its name, else its model or maker, else its first code. A name of
 * only spaces counts as none.
 */
export function deviceTitle(device: Pick<Device, 'name' | 'model' | 'manufacturer' | 'codes'>): string {
  return (
    device.name?.trim() ||
    device.model?.trim() ||
    device.manufacturer?.trim() ||
    device.codes[0]?.manualCode ||
    'Unnamed device'
  );
}

export interface Criteria {
  search: string;
  areaIds: string[];
  categoryIds: string[];
  tagNames: string[];
  protocols: Protocol[];
  /** External source keys (`homeassistant`, etc.) or `UNLINKED` (`__unlinked__`). */
  sources: string[];
  incompleteOnly: boolean;
  showRetired: boolean;
}

export const NO_CRITERIA: Criteria = {
  search: '',
  areaIds: [],
  categoryIds: [],
  tagNames: [],
  protocols: [],
  sources: [],
  incompleteOnly: false,
  showRetired: false,
};

/** Any filter besides the search. */
export function hasActiveFilters(c: Criteria): boolean {
  return activeFilterCount(c) > 0;
}

/** How many filter choices are on (each picked area, tag, … counts once), not counting the search. */
export function activeFilterCount(c: Criteria): number {
  return (
    c.areaIds.length +
    c.categoryIds.length +
    c.tagNames.length +
    c.protocols.length +
    c.sources.length +
    (c.incompleteOnly ? 1 : 0) +
    (c.showRetired ? 1 : 0)
  );
}

export interface NameLookup {
  areaName: (id: string) => string | undefined;
  categoryName: (id: string) => string | undefined;
}

/** Every filter narrows; values within one filter widen (Kitchen or Office). */
export function filterDevices<T extends Device>(devices: T[], c: Criteria, names: NameLookup): T[] {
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
    if (c.sources.length) {
      const matchesUnlinked = c.sources.includes(UNLINKED) && d.external.length === 0;
      const matchesSource = d.external.some((e) => c.sources.includes(e.source));
      if (!matchesUnlinked && !matchesSource) return false;
    }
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

export function sortDevices<T extends Device>(devices: T[], sortBy: SortBy, names: NameLookup): T[] {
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

export interface FilterOption {
  value: string;
  label: string;
  /** Devices in the whole vault with this value. */
  count: number;
}

export interface FilterChoices {
  areas: FilterOption[];
  categories: FilterOption[];
  tags: FilterOption[];
  /** Only the protocols some device has a code for. */
  protocols: FilterOption[];
  /** Connected or linked external systems plus Unlinked; empty when none exist. */
  sources: FilterOption[];
  incomplete: number;
  retired: number;
}

/** The filter choices with how many devices each holds, for the menus and the Filters sheet. */
export function filterOptions(
  devices: Device[],
  lists: {
    areas: { id: string; name: string }[];
    categories: { id: string; name: string }[];
    tags: { name: string }[];
    connectedSources?: readonly string[];
  }
): FilterChoices {
  const count = (pred: (d: Device) => boolean) => devices.filter(pred).length;
  const protocolCounts = new Map<Protocol, number>();
  for (const d of devices) {
    for (const p of new Set(d.codes.map((code) => code.protocol)))
      protocolCounts.set(p, (protocolCounts.get(p) ?? 0) + 1);
  }
  const sourceSet = new Set<string>(lists.connectedSources ?? []);
  for (const d of devices) {
    for (const ext of d.external) sourceSet.add(ext.source);
  }
  const sortedSources = [...sourceSet].sort(
    (a, b) =>
      Number(b === HOME_ASSISTANT_SOURCE) - Number(a === HOME_ASSISTANT_SOURCE) ||
      externalSourceLabel(a).localeCompare(externalSourceLabel(b))
  );
  const sources: FilterOption[] = sortedSources.length
    ? [
        ...sortedSources.map((source) => ({
          value: source,
          label: externalSourceLabel(source),
          count: count((d) => d.external.some((e) => e.source === source)),
        })),
        { value: UNLINKED, label: 'Unlinked', count: count((d) => d.external.length === 0) },
      ]
    : [];
  return {
    areas: [
      { value: UNASSIGNED, label: 'Unassigned', count: count((d) => !d.areaId) },
      ...lists.areas.map((a) => ({ value: a.id, label: a.name, count: count((d) => d.areaId === a.id) })),
    ],
    categories: lists.categories.map((c) => ({
      value: c.id,
      label: c.name,
      count: count((d) => d.categoryId === c.id),
    })),
    tags: lists.tags.map((t) => ({
      value: t.name,
      label: t.name,
      count: count((d) => d.tags.some((x) => x.name === t.name)),
    })),
    protocols: (Object.keys(PROTOCOL_LABELS) as Protocol[])
      .filter((p) => protocolCounts.has(p))
      .map((p) => ({ value: p, label: PROTOCOL_LABELS[p], count: protocolCounts.get(p)! })),
    sources,
    incomplete: count(isIncomplete),
    retired: count((d) => d.status === 'retired'),
  };
}
