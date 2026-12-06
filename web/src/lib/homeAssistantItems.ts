import {
  deviceTitle,
  homeAssistantProtocol,
  homeAssistantScore,
  matchReason,
  type Device,
  type HomeAssistantDevice,
  type HomeAssistantMatchReason,
} from '@pairbasket/shared';
import type { PickerItem } from '../components/FindPicker.js';

/** Why a Home Assistant device is suggested, in words. */
export const MATCH_REASONS: Record<HomeAssistantMatchReason, string> = {
  code: 'Same Z-Wave code',
  serial: 'Same serial number',
  model: 'Same maker, model and name',
  modelArea: 'Same maker, model and area',
  area: 'Same name and area',
};

const INTEGRATION_NAMES: Record<string, string> = {
  matter: 'Matter',
  zwave_js: 'Z-Wave',
  homekit_controller: 'HomeKit',
};

/** An integration as people know it: Matter, Z-Wave, HomeKit, or Home Assistant's own name (`cast`). */
export const integrationName = (integration: string | null) =>
  integration ? (INTEGRATION_NAMES[integration] ?? integration) : null;

const makerModel = (d: { manufacturer: string | null; model: string | null }) =>
  [d.manufacturer, d.model].filter(Boolean).join(' ');

/** A Home Assistant device's line under its name: area, maker and model, integration. */
export const haDetails = (ha: HomeAssistantDevice) =>
  [ha.area, makerModel(ha), integrationName(ha.integration)].filter(Boolean).join(' · ');

/** A Home Assistant device in one line, for a button showing what's chosen. */
export const haLabel = (ha: HomeAssistantDevice) =>
  [ha.name || 'Unnamed device', ha.area, makerModel(ha)].filter(Boolean).join(' · ');

/** A device here's line under its name: area, and maker and model. */
export const deviceDetails = (device: Device, areaName: string | null) =>
  [areaName, makerModel(device)].filter(Boolean).join(' · ');

/** The page of a Home Assistant device in Home Assistant. */
// Encoded: an id from an import can be any text, and must stay one path segment.
export const haPage = (url: string, haDeviceId: string) =>
  `${url}/config/devices/device/${encodeURIComponent(haDeviceId)}`;

/**
 * Home Assistant's devices to pick from for a device here, scored for it. `taken` says why one
 * can't be picked (another device is linked to it, or it's chosen for one); `ignored` are the
 * ones set aside, which go last.
 */
export function homeAssistantItems(
  device: Device,
  haDevices: HomeAssistantDevice[],
  areaName: string | null,
  taken: ReadonlyMap<string, string>,
  ignored: ReadonlySet<string> = new Set()
): PickerItem[] {
  return haDevices.map((ha) => {
    const reason = matchReason(device, ha, areaName);
    return {
      id: ha.id,
      name: ha.name,
      details: haDetails(ha),
      search: [ha.area, ha.manufacturer, ha.model, ha.integration, integrationName(ha.integration)],
      area: ha.area,
      score: homeAssistantScore(device, ha, areaName),
      reason: reason ? MATCH_REASONS[reason] : null,
      canHaveCodes: homeAssistantProtocol(ha.integration) !== null,
      taken: taken.get(ha.id) ?? null,
      ignored: ignored.has(ha.id),
    };
  });
}

/** Devices here to pick from for a Home Assistant device, scored for it. */
export function deviceItems(
  ha: HomeAssistantDevice,
  devices: Device[],
  areaNames: ReadonlyMap<string, string>,
  taken: ReadonlyMap<string, string>
): PickerItem[] {
  return devices.map((device) => {
    const areaName = device.areaId ? (areaNames.get(device.areaId) ?? null) : null;
    const reason = matchReason(device, ha, areaName);
    return {
      id: device.id,
      name: deviceTitle(device),
      details: deviceDetails(device, areaName),
      search: [areaName, device.manufacturer, device.model, device.serialNumber],
      area: areaName,
      score: homeAssistantScore(device, ha, areaName),
      reason: reason ? MATCH_REASONS[reason] : null,
      canHaveCodes: true,
      taken: taken.get(device.id) ?? null,
    };
  });
}
