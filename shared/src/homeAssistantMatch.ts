import { HOME_ASSISTANT_SOURCE } from './homeAssistant.js';
import type { HomeAssistantDevice } from './homeAssistantApi.js';
import type { Device, Protocol } from './schemas.js';

/**
 * Suggesting which Home Assistant device each PairBasket device is, for the matching screen and
 * the picker in a device's Edit dialog. Home Assistant has no pairing codes, so this goes by what
 * both know: serial number, maker and model, name and area. A person confirms every link.
 */

/** Why a Home Assistant device is suggested, from surest to least sure. */
export type HomeAssistantMatchReason = 'serial' | 'model' | 'area';

export interface HomeAssistantSuggestion {
  haDeviceId: string;
  reason: HomeAssistantMatchReason;
}

/** What a PairBasket device is matched by. Its codes, when given, say which integration it's likely in. */
export type MatchableDevice = Pick<
  Device,
  'id' | 'name' | 'manufacturer' | 'model' | 'serialNumber' | 'areaId' | 'externalSource' | 'externalId'
> &
  Partial<Pick<Device, 'codes'>>;

/**
 * Home Assistant's integrations for the kinds of pairing code PairBasket keeps. Only devices from
 * these can have a code; the rest (Chromecasts, phones, cloud services) are added another way.
 */
const CODE_INTEGRATIONS: Readonly<Record<string, Protocol>> = {
  matter: 'matter',
  zwave_js: 'zwave',
  homekit_controller: 'homekit',
};

/** The kind of pairing code a Home Assistant device would have, from its integration; null when none. */
export function homeAssistantProtocol(integration: string | null): Protocol | null {
  return (integration && CODE_INTEGRATIONS[integration]) || null;
}

/** Whether every word typed is found in the text (case, accents and punctuation ignored). */
export function matchesWords(query: string, ...fields: (string | null | undefined)[]): boolean {
  const words = normalizeForMatch(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const text = ` ${fields.map(normalizeForMatch).join(' ')} `;
  return words.every((w) => text.includes(w));
}

const TIER: Record<HomeAssistantMatchReason, number> = { serial: 3, model: 2, area: 1 };

/** Lowercased, accents dropped, and anything but letters and digits made a single space. */
export function normalizeForMatch(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Two names are close when they're the same once case, spacing and punctuation are ignored, or
 * every word of one is in the other: Home Assistant names often add the area ("Kitchen pantry
 * light" for "Pantry light").
 */
export function namesClose(a: string | null | undefined, b: string | null | undefined): boolean {
  const wordsA = normalizeForMatch(a).split(' ').filter(Boolean);
  const wordsB = normalizeForMatch(b).split(' ').filter(Boolean);
  if (!wordsA.length || !wordsB.length) return false;
  const [shorter, longer] = wordsA.length <= wordsB.length ? [wordsA, wordsB] : [wordsB, wordsA];
  const set = new Set(longer);
  return shorter.every((w) => set.has(w));
}

const same = (a: string | null | undefined, b: string | null | undefined) => {
  const x = normalizeForMatch(a);
  return x !== '' && x === normalizeForMatch(b);
};

/** Serial numbers compared without spaces or dashes. One of a few characters ("0", "N/A") says nothing. */
const sameSerial = (a: string | null | undefined, b: string | null | undefined) => {
  const x = normalizeForMatch(a).replace(/ /g, '');
  return x.length >= 4 && x === normalizeForMatch(b).replace(/ /g, '');
};

/** How well a Home Assistant device fits a PairBasket device: its reason, or null when it doesn't. */
export function matchReason(
  device: MatchableDevice,
  ha: HomeAssistantDevice,
  areaName: string | null
): HomeAssistantMatchReason | null {
  if (sameSerial(device.serialNumber, ha.serialNumber)) return 'serial';
  const close = namesClose(device.name, ha.name);
  if (close && same(device.manufacturer, ha.manufacturer) && same(device.model, ha.model)) return 'model';
  if (close && same(areaName, ha.area)) return 'area';
  return null;
}

/**
 * A score for ordering a picker's list, likeliest first: the match reasons, then a close name,
 * the same maker and model, or the same area alone.
 */
export function homeAssistantScore(device: MatchableDevice, ha: HomeAssistantDevice, areaName: string | null): number {
  // Its kind of code fits the integration Home Assistant has it from: a small lift, to break ties.
  const protocol = homeAssistantProtocol(ha.integration);
  const fits = protocol !== null && (device.codes ?? []).some((c) => c.protocol === protocol) ? 15 : 0;
  const reason = matchReason(device, ha, areaName);
  if (reason) return 100 * TIER[reason] + fits;
  let score = fits;
  if (namesClose(device.name, ha.name)) score += 30;
  if (same(device.manufacturer, ha.manufacturer)) score += same(device.model, ha.model) ? 20 : 5;
  if (same(areaName, ha.area)) score += 10;
  return score;
}

/** Home Assistant's devices, likeliest first for a device, then by name. */
export function rankHomeAssistantDevices(
  device: MatchableDevice,
  haDevices: HomeAssistantDevice[],
  areaName: string | null
): HomeAssistantDevice[] {
  return haDevices
    .map((ha) => ({ ha, score: homeAssistantScore(device, ha, areaName) }))
    .sort((a, b) => b.score - a.score || a.ha.name.localeCompare(b.ha.name))
    .map((s) => s.ha);
}

/**
 * A suggestion for each PairBasket device not linked to Home Assistant yet: the Home Assistant
 * device it fits best that no device is linked to. Devices with an id from another source (a
 * script's import) get none, since linking would replace that id: they're left to pick by hand.
 *
 * A device that fits two Home Assistant devices equally well gets none. A Home Assistant device
 * wanted by two PairBasket devices goes to the one that fits it best, if only one does; otherwise
 * to neither.
 */
export function suggestHomeAssistantLinks(
  devices: MatchableDevice[],
  haDevices: HomeAssistantDevice[],
  areaNames: ReadonlyMap<string, string>
): Map<string, HomeAssistantSuggestion> {
  const linked = new Set(
    devices.filter((d) => d.externalSource === HOME_ASSISTANT_SOURCE).map((d) => d.externalId as string)
  );
  const free = haDevices.filter((ha) => !linked.has(ha.id));

  // Each device's best fit, when there's exactly one at its best tier.
  const wanted = new Map<string, { deviceId: string; reason: HomeAssistantMatchReason }[]>();
  for (const device of devices) {
    if (device.externalId !== null) continue;
    const areaName = device.areaId ? (areaNames.get(device.areaId) ?? null) : null;
    let best: HomeAssistantDevice[] = [];
    let bestTier = 0;
    let bestReason: HomeAssistantMatchReason | null = null;
    for (const ha of free) {
      const reason = matchReason(device, ha, areaName);
      if (!reason) continue;
      const tier = TIER[reason];
      if (tier > bestTier) {
        best = [ha];
        bestTier = tier;
        bestReason = reason;
      } else if (tier === bestTier) {
        best.push(ha);
      }
    }
    if (best.length !== 1 || !bestReason) continue;
    const list = wanted.get(best[0].id) ?? [];
    list.push({ deviceId: device.id, reason: bestReason });
    wanted.set(best[0].id, list);
  }

  const suggestions = new Map<string, HomeAssistantSuggestion>();
  for (const [haDeviceId, wanters] of wanted) {
    const top = Math.max(...wanters.map((w) => TIER[w.reason]));
    const winners = wanters.filter((w) => TIER[w.reason] === top);
    if (winners.length === 1) suggestions.set(winners[0].deviceId, { haDeviceId, reason: winners[0].reason });
  }
  return suggestions;
}
