import { PROTOCOL_LABELS, UNASSIGNED, UNLINKED, externalSourceLabel, plural, type SortBy } from '@pairbasket/shared';
import { AlertCircle, SlidersHorizontal } from 'lucide-react';
import type { DeviceFilters } from '../hooks/useDeviceFilters.js';
import { isTouchDevice } from '../lib/secureScan.js';
import { TextButton } from './Button.js';
import { RemoveChip } from './Chip.js';
import { MultiSelectDropdown } from './MultiSelectDropdown.js';
import { ToolbarButton, ToolbarSelect } from './ToolbarControl.js';

/**
 * The bar above the devices: All, Incomplete, the filter menus (on a phone, one Filters
 * button that opens the sheet), Retired, Sort and Select; and below it, a chip for each filter
 * that's on, to take it off.
 */
export function FilterBar({
  filters,
  total,
  hasTags,
  selecting,
  onToggleSelect,
  onOpenSheet,
}: {
  filters: DeviceFilters;
  /** Every device, for "All (n)". */
  total: number;
  hasTags: boolean;
  selecting: boolean;
  onToggleSelect: () => void;
  onOpenSheet: () => void;
}) {
  const { criteria, update, choices, areaMap, catMap } = filters;
  const without = <T,>(list: T[], item: T) => list.filter((x) => x !== item);
  const selectShortcut = isTouchDevice()
    ? 'press and hold a device'
    : `${navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}-click a device`;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        {/* Scrolls sideways when narrow. The padding (taken back by the negative margin) leaves
            room for a chip's focus ring, which the scrolling row would otherwise clip. */}
        <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar min-w-0 p-1 -mx-1 -my-0.5">
          {/* Phones: every filter in one sheet instead of a row of menus that scrolls
              off-screen. Incomplete and Sort stay in the bar. */}
          <ToolbarButton onClick={onOpenSheet} active={filters.activeCount > 0} className="sm:hidden">
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>
              Filters
              {filters.activeCount > 0 && ` (${filters.activeCount})`}
            </span>
          </ToolbarButton>

          <ToolbarButton onClick={filters.clearFilters} pressed={!filters.active} className="max-sm:hidden">
            <span>All</span>
            <span className="hidden sm:inline"> ({total})</span>
          </ToolbarButton>

          {choices.incomplete > 0 && (
            <ToolbarButton
              onClick={() => update({ incompleteOnly: !criteria.incompleteOnly })}
              pressed={criteria.incompleteOnly}
              tone="amber"
              title={plural(choices.incomplete, 'incomplete device')}
              aria-label={plural(choices.incomplete, 'incomplete device')}>
              <AlertCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="sm:hidden font-semibold tabular-nums">{choices.incomplete}</span>
              <span className="hidden sm:inline">Incomplete ({choices.incomplete})</span>
            </ToolbarButton>
          )}

          <div className="hidden sm:contents">
            <MultiSelectDropdown
              label="Areas"
              options={choices.areas}
              selected={criteria.areaIds}
              onChange={(areaIds) => update({ areaIds })}
            />
            <MultiSelectDropdown
              label="Categories"
              options={choices.categories}
              selected={criteria.categoryIds}
              onChange={(categoryIds) => update({ categoryIds })}
            />
            {hasTags && (
              <MultiSelectDropdown
                label="Tags"
                options={choices.tags}
                selected={criteria.tagNames}
                onChange={(tagNames) => update({ tagNames })}
              />
            )}
            {/* Only offered once the vault holds more than one protocol. */}
            {(choices.protocols.length > 1 || criteria.protocols.length > 0) && (
              <MultiSelectDropdown
                label="Protocols"
                options={choices.protocols}
                selected={criteria.protocols}
                onChange={(protocols) => update({ protocols: protocols as typeof criteria.protocols })}
              />
            )}
            {(choices.sources.length > 0 || criteria.sources.length > 0) && (
              <MultiSelectDropdown
                label="Linked"
                options={choices.sources}
                selected={criteria.sources}
                onChange={(sources) => update({ sources })}
              />
            )}
            {choices.retired > 0 && (
              <ToolbarButton
                onClick={() => update({ showRetired: !criteria.showRetired })}
                pressed={criteria.showRetired}>
                Retired ({choices.retired})
              </ToolbarButton>
            )}
          </div>

          <ToolbarSelect
            value={filters.sortBy}
            onChange={(e) => filters.setSortBy(e.target.value as SortBy)}
            aria-label="Sort devices">
            <option value="updated">Sort: Updated</option>
            <option value="name">Sort: Name</option>
            <option value="newest">Sort: Newest</option>
            <option value="area">Group by area</option>
          </ToolbarSelect>
        </div>

        <div className="shrink-0 flex items-center gap-1.5">
          <ToolbarButton
            onClick={onToggleSelect}
            title={
              selecting
                ? 'Stop selecting (Esc)'
                : `Select devices to edit, merge or delete. Shortcut: ${selectShortcut}.`
            }
            active={selecting}>
            {selecting ? 'Cancel' : 'Select'}
          </ToolbarButton>
        </div>
      </div>

      {filters.active && (
        <div className="flex flex-wrap items-center gap-1.5">
          {criteria.incompleteOnly && (
            <RemoveChip tone="amber" onRemove={() => update({ incompleteOnly: false })}>
              Incomplete
            </RemoveChip>
          )}
          {criteria.areaIds.map((id) => (
            <RemoveChip key={id} onRemove={() => update({ areaIds: without(criteria.areaIds, id) })}>
              {`Area: ${id === UNASSIGNED ? 'Unassigned' : (areaMap.get(id)?.name ?? id)}`}
            </RemoveChip>
          ))}
          {criteria.categoryIds.map((id) => (
            <RemoveChip key={id} onRemove={() => update({ categoryIds: without(criteria.categoryIds, id) })}>
              {`Category: ${catMap.get(id)?.name ?? id}`}
            </RemoveChip>
          ))}
          {criteria.tagNames.map((name) => (
            <RemoveChip key={name} onRemove={() => update({ tagNames: without(criteria.tagNames, name) })}>
              {`Tag: ${name}`}
            </RemoveChip>
          ))}
          {criteria.protocols.map((p) => (
            <RemoveChip key={p} onRemove={() => update({ protocols: without(criteria.protocols, p) })}>
              {`Protocol: ${PROTOCOL_LABELS[p]}`}
            </RemoveChip>
          ))}
          {criteria.sources.map((s) => (
            <RemoveChip key={s} onRemove={() => update({ sources: without(criteria.sources, s) })}>
              {s === UNLINKED ? 'Unlinked' : `Linked: ${externalSourceLabel(s)}`}
            </RemoveChip>
          ))}
          <TextButton onClick={filters.clearFilters} tone="muted" className="px-2 py-1 text-[11px]">
            Clear all
          </TextButton>
        </div>
      )}
    </div>
  );
}
