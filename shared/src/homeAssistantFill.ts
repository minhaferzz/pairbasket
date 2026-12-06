import type { HomeAssistantDevice } from './homeAssistantApi.js';

/** The fields a device's Home Assistant device can fill: only ones that are empty. */
export type HomeAssistantFillField = 'manufacturer' | 'model' | 'serialNumber' | 'area';

export const HOME_ASSISTANT_FILL_LABELS: Record<HomeAssistantFillField, string> = {
  manufacturer: 'Manufacturer',
  model: 'Model',
  serialNumber: 'Serial number',
  area: 'Area',
};

/** What's checked for blanks: a saved device, or what's typed in its form. */
export interface FillableDevice {
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  areaId: string | null;
}

/** One blank and what fills it. */
export interface HomeAssistantFillItem {
  field: HomeAssistantFillField;
  /** As shown: the text, or for the area its name. */
  value: string;
}

export interface HomeAssistantFill {
  /** The blanks it fills, in the form's order. */
  items: HomeAssistantFillItem[];
  /** The change to save: only blank fields, each with Home Assistant's value. */
  changes: { manufacturer?: string; model?: string; serialNumber?: string; areaId?: string };
  /**
   * Home Assistant's area when the device has none and no area here has that name: it's only
   * suggested, as making an area is the person's call. Not in `items` or `changes`.
   */
  newArea: string | null;
}

/** The longest manufacturer, model or serial number a device takes. */
const MAX_TEXT = 120;
/** The longest device name `CreateDeviceSchema` / `UpdateDeviceSchema` takes. */
const MAX_NAME = 150;
/** The longest area name `CreateAreaSchema` takes. */
const MAX_AREA = 100;

const blank = (value: string | null | undefined) => !value?.trim();
const text = (value: string | null | undefined, max = MAX_TEXT) => value?.trim().slice(0, max) || null;
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/**
 * What a device's Home Assistant device would fill in: its manufacturer, model, serial number
 * and area, each only where the device's is empty and Home Assistant has one. The area is
 * matched to one here by name, in any case; one PairBasket doesn't have is `newArea`.
 */
export function homeAssistantFill(
  device: FillableDevice,
  ha: Pick<HomeAssistantDevice, 'manufacturer' | 'model' | 'serialNumber' | 'area'>,
  areas: readonly { id: string; name: string }[]
): HomeAssistantFill {
  const fill: HomeAssistantFill = { items: [], changes: {}, newArea: null };
  for (const field of ['manufacturer', 'model', 'serialNumber'] as const) {
    const value = text(ha[field]);
    if (!value || !blank(device[field])) continue;
    fill.items.push({ field, value });
    fill.changes[field] = value;
  }
  const areaName = ha.area?.trim();
  if (areaName && blank(device.areaId)) {
    const area = areas.find((a) => sameName(a.name, areaName));
    if (area) {
      fill.items.push({ field: 'area', value: area.name });
      fill.changes.areaId = area.id;
    } else {
      const capped = areaName.slice(0, MAX_AREA).trim();
      if (capped) fill.newArea = capped;
    }
  }
  return fill;
}

/** "Manufacturer: Aqara · Model: P2": what a fill puts where, on one line. */
export function describeHomeAssistantFill(items: readonly HomeAssistantFillItem[]): string {
  return items.map((item) => `${HOME_ASSISTANT_FILL_LABELS[item.field]}: ${item.value}`).join(' · ');
}

/** Rename & area drift detection: only non-empty fields where PairBasket and HA disagree. */
export type HomeAssistantDiffField = 'name' | 'area';

export const HOME_ASSISTANT_DIFF_LABELS: Record<HomeAssistantDiffField, string> = {
  name: 'Name',
  area: 'Area',
};

export interface DiffableDevice {
  name: string | null;
  areaId: string | null;
}

export interface HomeAssistantDiffItem {
  field: HomeAssistantDiffField;
  from: string;
  to: string;
}

export interface HomeAssistantDiff {
  items: HomeAssistantDiffItem[];
  changes: { name?: string; areaId?: string };
  newArea: string | null;
  /** Current area name when `newArea` would replace it. */
  fromArea: string | null;
}

/**
 * Finds name or area changes on an already-linked device where both PairBasket and Home Assistant
 * have a non-empty value that differs. Empty fields stay with `homeAssistantFill`.
 */
export function homeAssistantDiff(
  device: DiffableDevice,
  ha: Pick<HomeAssistantDevice, 'name' | 'area'>,
  areas: readonly { id: string; name: string }[]
): HomeAssistantDiff {
  const diff: HomeAssistantDiff = { items: [], changes: {}, newArea: null, fromArea: null };
  const currentName = device.name?.trim();
  const haName = text(ha.name, MAX_NAME);
  if (currentName && haName && currentName !== haName) {
    diff.items.push({ field: 'name', from: currentName, to: haName });
    diff.changes.name = haName;
  }

  const currentArea = device.areaId ? areas.find((a) => a.id === device.areaId) : undefined;
  const haArea = ha.area?.trim();
  if (currentArea && haArea && !sameName(currentArea.name, haArea)) {
    const existing = areas.find((a) => sameName(a.name, haArea));
    if (existing) {
      diff.items.push({ field: 'area', from: currentArea.name, to: existing.name });
      diff.changes.areaId = existing.id;
    } else {
      const capped = haArea.slice(0, MAX_AREA).trim();
      if (capped) {
        diff.newArea = capped;
        diff.fromArea = currentArea.name;
      }
    }
  }
  return diff;
}

/** "Name: Desk Lamp -> Reading Lamp · Area: Office -> Living Room". */
export function describeHomeAssistantDiff(items: readonly HomeAssistantDiffItem[]): string {
  return items.map((item) => `${HOME_ASSISTANT_DIFF_LABELS[item.field]}: ${item.from} \u2192 ${item.to}`).join(' · ');
}
