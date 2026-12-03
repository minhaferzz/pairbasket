import type { Area, Category, Device } from '@pairbasket/shared';
import { ChevronDown, ChevronRight, QrCode } from 'lucide-react';
import type { AreaGroup } from '../hooks/useDeviceFilters.js';
import type { Selection } from '../hooks/useSelection.js';
import { Button, TextButton } from './Button.js';
import { Chip } from './Chip.js';
import { DeviceCard } from './DeviceCard.js';

const GRID = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4';

/**
 * The devices: a grid, or with Group by area, a section per area that can be collapsed. Before
 * there are any devices it says how to add one; when filters hide them all it says so.
 */
export function DeviceGrid({
  loading,
  total,
  devices,
  groups,
  byArea,
  collapsed,
  onToggleArea,
  areaMap,
  catMap,
  selection,
  onAdd,
}: {
  loading: boolean;
  /** Every device: none at all is a different empty state from none matching. */
  total: number;
  /** The devices that match, sorted. */
  devices: Device[];
  groups: AreaGroup[];
  byArea: boolean;
  /** Area keys whose section is closed. */
  collapsed: Set<string>;
  onToggleArea: (key: string) => void;
  areaMap: Map<string, Area>;
  catMap: Map<string, Category>;
  selection: Selection;
  onAdd: () => void;
}) {
  const card = (d: Device) => (
    <DeviceCard
      key={d.id}
      device={d}
      area={d.areaId ? areaMap.get(d.areaId) : undefined}
      category={d.categoryId ? catMap.get(d.categoryId) : undefined}
      selectMode={selection.selecting}
      selected={selection.isSelected(d.id)}
      onActivate={selection.activate}
      onLongPress={selection.longPress}
    />
  );

  if (loading) return <div className="py-16 text-center text-sm text-muted">Loading your devices...</div>;

  if (devices.length === 0) {
    return (
      <div className="py-16 px-4 text-center rounded-2xl border border-dashed border-line-strong bg-surface/50 space-y-3">
        <QrCode className="w-10 h-10 mx-auto text-slate-400" />
        <div className="text-sm font-semibold">{total === 0 ? 'Your PairBasket is empty' : 'No matching devices'}</div>
        <p className="text-xs text-muted max-w-md mx-auto">
          {total === 0
            ? 'Scan a Matter QR sticker with your camera, upload a photo of a box label, or type an 11/21-digit setup code to get started.'
            : 'Try clearing your search or switching area/category filters.'}
        </p>
        {total === 0 && (
          <Button onClick={onAdd} variant="primary">
            Scan your first code
          </Button>
        )}
      </div>
    );
  }

  if (!byArea) return <div className={GRID}>{devices.map(card)}</div>;

  return (
    <div className="space-y-5">
      {groups.map((group) => {
        const isCollapsed = collapsed.has(group.key);
        return (
          <section key={group.key} className="space-y-3">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-line">
              <button
                type="button"
                onClick={() => onToggleArea(group.key)}
                aria-expanded={!isCollapsed}
                className="flex items-center gap-2 text-left cursor-pointer group">
                {isCollapsed ? (
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-control" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-control" />
                )}
                <h2 className="text-sm font-semibold">{group.name}</h2>
                <Chip className="border border-line">{group.devices.length}</Chip>
              </button>
              {selection.selecting && (
                <TextButton onClick={() => selection.add(group.devices)} className="text-xs">
                  Select area
                </TextButton>
              )}
            </div>
            {!isCollapsed && <div className={GRID}>{group.devices.map(card)}</div>}
          </section>
        );
      })}
    </div>
  );
}
