import { HOME_ASSISTANT_SOURCE } from './homeAssistant.js';
import type { HomeAssistantDevice } from './homeAssistantApi.js';
import { externalIdFor, type Device, type Protocol } from './schemas.js';

/**
 * Suggesting which Home Assistant device each PairBasket device is, for the matching screen and
 * the picker in a device's Edit dialog. Home Assistant keeps pairing codes only for Z-Wave devices
 * on Z-Wave JS's SmartStart list; for the rest this goes by what both know: serial number, maker
 * and model, name and area. A person confirms every link.
 */

/**
 * Why a Home Assistant device is suggested, from surest to least sure: the same Z-Wave DSK; the
 * same serial number; the same maker and model with a close name; the same maker and model in the
 * same area; a close name in the same area.
 */
export type HomeAssistantMatchReason = 'code' | 'serial' | 'model' | 'modelArea' | 'area';

export interface HomeAssistantSuggestion {
  haDeviceId: string;
  reason: HomeAssistantMatchReason;
}

/** What a PairBasket device is matched by. Its codes, when given, say which integration it's likely in. */
export type MatchableDevice = Pick<
  Device,
  'id' | 'name' | 'manufacturer' | 'model' | 'serialNumber' | 'areaId' | 'external'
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
  return integration && Object.hasOwn(CODE_INTEGRATIONS, integration) ? CODE_INTEGRATIONS[integration]! : null;
}

/** Whether every word typed is found in the text (case, accents and punctuation ignored). */
export function matchesWords(query: string, ...fields: (string | null | undefined)[]): boolean {
  const words = normalizeForMatch(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const text = ` ${fields.map(normalizeForMatch).join(' ')} `;
  return words.every((w) => text.includes(w));
}

const TIER: Record<HomeAssistantMatchReason, number> = { code: 5, serial: 4, model: 3, modelArea: 2, area: 1 };

/** A DSK's digits, so `12345-67890-…` and the same digits spaced differently compare equal. */
const dskDigits = (dsk: string) => dsk.replace(/\D/g, '');

/** Whether one of the device's Z-Wave codes is the DSK Home Assistant has for its device. */
export function hasDsk(device: Partial<Pick<Device, 'codes'>>, dsk: string | null | undefined): boolean {
  const digits = dsk ? dskDigits(dsk) : '';
  return (
    digits.length === 40 &&
    (device.codes ?? []).some((c) => c.protocol === 'zwave' && dskDigits(c.manualCode) === digits)
  );
}

/** Lowercased, accents dropped, and anything but letters and digits made a single space. */
export function normalizeForMatch(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const words = (text: string | null | undefined) => normalizeForMatch(text).split(' ').filter(Boolean);

/** Whether `word` is the initials of some words in a row in `list`: "aqs" in "air quality sensor". */
const isInitials = (word: string, list: string[]) =>
  word.length >= 2 &&
  list.some(
    (_, start) =>
      list
        .slice(start, start + word.length)
        .map((w) => w[0])
        .join('') === word
  );

/**
 * Whether every word in `needle` is accounted for in `haystack`: either present as a word,
 * standing for the initials of consecutive words in `haystack`, or part of consecutive words
 * whose initials appear as a word in `haystack`.
 */
function wordsCovered(needle: string[], haystack: string[]): boolean {
  const set = new Set(haystack);
  const abbrs = haystack.filter((w) => w.length >= 2);
  const seen = new Set<number>();
  const cover = (i: number): boolean => {
    if (i === needle.length) return true;
    if (seen.has(i)) return false;
    seen.add(i);
    if ((set.has(needle[i]) || isInitials(needle[i], haystack)) && cover(i + 1)) return true;
    return abbrs.some(
      (abbr) =>
        i + abbr.length <= needle.length &&
        needle
          .slice(i, i + abbr.length)
          .map((w) => w[0])
          .join('') === abbr &&
        cover(i + abbr.length)
    );
  };
  return cover(0);
}

/**
 * Two names are close when, once case, spacing and punctuation are ignored, every word of one is
 * in the other, or is the initials of words in it: Home Assistant names often add the area
 * ("Kitchen pantry light" for "Pantry light") or shorten ("Office AQS" for "Office Air Quality
 * Sensor"). A name that's only an area's ("Olivia" in Olivia) says nothing about which device it
 * is, so it's close only to the same name.
 */
export function namesClose(
  a: string | null | undefined,
  b: string | null | undefined,
  areas: (string | null | undefined)[] = []
): boolean {
  const [wordsA, wordsB] = [words(a), words(b)];
  if (!wordsA.length || !wordsB.length) return false;
  if (wordsA.join(' ') === wordsB.join(' ')) return true;
  const areaWords = new Set(areas.flatMap(words));
  if ([wordsA, wordsB].some((list) => list.every((w) => areaWords.has(w)))) return false;
  return wordsCovered(wordsA, wordsB) || wordsCovered(wordsB, wordsA);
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

/**
 * Models compared without spaces or punctuation, or one in the other's words: Home Assistant
 * and a label often differ by a description ("ALPSTUGA" and "ALPSTUGA air quality monitor").
 */
const sameModel = (a: string | null | undefined, b: string | null | undefined) => {
  const [x, y] = [words(a), words(b)];
  if (!x.length || !y.length) return false;
  if (x.join('') === y.join('')) return true;
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  return shorter.join('').length >= 4 && shorter.every((w) => longer.includes(w));
};

/** How well a Home Assistant device fits a PairBasket device: its reason, or null when it doesn't. */
export function matchReason(
  device: MatchableDevice,
  ha: HomeAssistantDevice,
  areaName: string | null
): HomeAssistantMatchReason | null {
  if (hasDsk(device, ha.zwaveDsk)) return 'code';
  if (sameSerial(device.serialNumber, ha.serialNumber)) return 'serial';
  const close = namesClose(device.name, ha.name, [areaName, ha.area]);
  const sameKind = same(device.manufacturer, ha.manufacturer) && sameModel(device.model, ha.model);
  const sameArea = same(areaName, ha.area);
  if (close && sameKind) return 'model';
  if (sameKind && sameArea) return 'modelArea';
  if (close && sameArea) return 'area';
  return null;
}

/** Whether two names are identical once shared area words are stripped, with at least two words remaining. */
const sameNameWithoutArea = (a: string | null | undefined, b: string | null | undefined, areaName: string | null) => {
  const areaWords = new Set(words(areaName));
  if (!areaWords.size) return false;
  const strip = (text: string | null | undefined) => words(text).filter((w) => !areaWords.has(w));
  const [x, y] = [strip(a), strip(b)];
  return x.length >= 2 && x.join(' ') === y.join(' ');
};

/** Whether two area names share every word of the shorter one ("Living" and "Living Room"). */
const areasClose = (a: string | null | undefined, b: string | null | undefined) => {
  const [x, y] = [words(a), words(b)];
  if (!x.length || !y.length) return false;
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  return shorter.every((w) => longer.includes(w));
};

/**
 * Ranks a matched pair: tier first (100 per tier, max 65 bonus so tiers never cross), breaking
 * ties within the same tier by area agreement, name exactness, and protocol fit.
 */
function matchRank(
  device: MatchableDevice,
  ha: HomeAssistantDevice,
  areaName: string | null,
  reason: HomeAssistantMatchReason
): number {
  const pbArea = normalizeForMatch(areaName);
  const haArea = normalizeForMatch(ha.area);
  const areaBonus = pbArea && haArea ? (pbArea === haArea ? 30 : areasClose(areaName, ha.area) ? 20 : 0) : 10;
  const nameBonus = same(device.name, ha.name)
    ? 20
    : pbArea && pbArea === haArea && sameNameWithoutArea(device.name, ha.name, areaName)
      ? 15
      : 0;
  const protocol = homeAssistantProtocol(ha.integration);
  const protocolBonus = protocol !== null && (device.codes ?? []).some((c) => c.protocol === protocol) ? 15 : 0;
  return TIER[reason] * 100 + areaBonus + nameBonus + protocolBonus;
}

/**
 * A score for ordering a picker's list, likeliest first: the match reasons (ranked with tie-breakers),
 * then a close name, the same maker and model, or the same area alone.
 */
export function homeAssistantScore(device: MatchableDevice, ha: HomeAssistantDevice, areaName: string | null): number {
  const reason = matchReason(device, ha, areaName);
  if (reason) return matchRank(device, ha, areaName, reason);
  // Its kind of code fits the integration Home Assistant has it from: a small lift, to break ties.
  const protocol = homeAssistantProtocol(ha.integration);
  let score = protocol !== null && (device.codes ?? []).some((c) => c.protocol === protocol) ? 15 : 0;
  if (namesClose(device.name, ha.name, [areaName, ha.area])) score += 30;
  if (same(device.manufacturer, ha.manufacturer)) score += sameModel(device.model, ha.model) ? 20 : 5;
  if (same(areaName, ha.area)) score += 10;
  else if (areasClose(areaName, ha.area)) score += 5;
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
 * device it fits best that no device is linked to. Ids a device has from other systems don't
 * matter: a Home Assistant link joins them.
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
    devices.map((d) => externalIdFor(d, HOME_ASSISTANT_SOURCE)).filter((id): id is string => id !== null)
  );
  const free = haDevices.filter((ha) => !linked.has(ha.id));

  // Each device's best fit, when there's exactly one at its best rank.
  const wanted = new Map<string, { deviceId: string; reason: HomeAssistantMatchReason; rank: number }[]>();
  for (const device of devices) {
    if (externalIdFor(device, HOME_ASSISTANT_SOURCE) !== null) continue;
    const areaName = device.areaId ? (areaNames.get(device.areaId) ?? null) : null;
    let best: HomeAssistantDevice[] = [];
    let bestRank = 0;
    let bestReason: HomeAssistantMatchReason | null = null;
    for (const ha of free) {
      const reason = matchReason(device, ha, areaName);
      if (!reason) continue;
      const rank = matchRank(device, ha, areaName, reason);
      if (rank > bestRank) {
        best = [ha];
        bestRank = rank;
        bestReason = reason;
      } else if (rank === bestRank) {
        best.push(ha);
      }
    }
    if (best.length !== 1 || !bestReason) continue;
    const list = wanted.get(best[0].id) ?? [];
    list.push({ deviceId: device.id, reason: bestReason, rank: bestRank });
    wanted.set(best[0].id, list);
  }

  const suggestions = new Map<string, HomeAssistantSuggestion>();
  for (const [haDeviceId, wanters] of wanted) {
    const top = Math.max(...wanters.map((w) => w.rank));
    const winners = wanters.filter((w) => w.rank === top);
    if (winners.length === 1) suggestions.set(winners[0].deviceId, { haDeviceId, reason: winners[0].reason });
  }
  return suggestions;
}
