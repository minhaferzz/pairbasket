import { HOME_ASSISTANT_SOURCE } from './homeAssistant.js';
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

const blank = (value: string | null | undefined) => !value?.trim();
const text = (value: string | null | undefined) => value?.trim().slice(0, MAX_TEXT) || null;
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** The id of the Home Assistant device a device is linked to, or null. */
export function linkedHomeAssistantId(device: { externalSource: string | null; externalId: string | null }) {
  return device.externalSource === HOME_ASSISTANT_SOURCE ? device.externalId : null;
}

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
      fill.newArea = areaName;
    }
  }
  return fill;
}

/** "Manufacturer: Aqara · Model: P2": what a fill puts where, on one line. */
export function describeHomeAssistantFill(items: readonly HomeAssistantFillItem[]): string {
  return items.map((item) => `${HOME_ASSISTANT_FILL_LABELS[item.field]}: ${item.value}`).join(' · ');
}
