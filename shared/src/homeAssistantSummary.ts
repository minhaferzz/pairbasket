import { plural } from './format.js';
import { HOME_ASSISTANT_SOURCE } from './homeAssistant.js';
import type { HomeAssistantDevice } from './homeAssistantApi.js';
import { suggestHomeAssistantLinks, type MatchableDevice } from './homeAssistantMatch.js';
import { externalIdFor } from './schemas.js';

/**
 * How linking to Home Assistant stands, in numbers only: what the dashboard strip says on the
 * web and on the phone. `null` counts are ones only Home Assistant's devices can tell (not read
 * yet, or it couldn't be reached).
 */
export interface HomeAssistantSummary {
  /** Devices here. */
  total: number;
  /** Devices here linked to a Home Assistant device. */
  linked: number;
  /** Unlinked devices here with one clear match there (as Match & sync suggests). */
  suggested: number | null;
  /** Home Assistant devices with a Z-Wave SmartStart code that no device here is linked to. */
  zwaveCodes: number | null;
  /** Devices linked to a Home Assistant device that isn't there anymore. */
  needsRepair: number | null;
}

/**
 * The summary from the devices here and, when read, Home Assistant's. Devices set aside on the
 * matching screen (`ignored`) count toward nothing, as there.
 */
export function homeAssistantSummary(
  devices: readonly MatchableDevice[],
  haDevices: readonly HomeAssistantDevice[] | null,
  areas: readonly { id: string; name: string }[],
  ignored: ReadonlySet<string>
): HomeAssistantSummary {
  const linkedIds = devices
    .map((d) => externalIdFor(d, HOME_ASSISTANT_SOURCE))
    .filter((id): id is string => id !== null);
  const base = { total: devices.length, linked: linkedIds.length };
  if (!haDevices) return { ...base, suggested: null, zwaveCodes: null, needsRepair: null };

  const there = new Set(haDevices.map((ha) => ha.id));
  const linked = new Set(linkedIds);
  const visible = haDevices.filter((ha) => !ignored.has(ha.id));
  const areaNames = new Map(areas.map((a) => [a.id, a.name]));
  return {
    ...base,
    suggested: suggestHomeAssistantLinks([...devices], visible, areaNames).size,
    zwaveCodes: visible.filter((ha) => ha.zwaveDsk && !linked.has(ha.id)).length,
    needsRepair: linkedIds.filter((id) => !there.has(id)).length,
  };
}

/**
 * The summary in words, as the strip shows it: "38 of 63 devices linked · 20 suggested · 1 Z-Wave
 * code" on the web, or with `compact` for a phone's one line, "38 of 63 linked · 20 suggested ·
 * 1 Z-Wave"; what needs attention ("2 need repair"); and whether there's anything to do in Match & sync.
 */
export function homeAssistantSummaryParts(
  s: HomeAssistantSummary,
  { compact = false }: { compact?: boolean } = {}
): {
  text: string;
  attention: string | null;
  hasAction: boolean;
} {
  const linked =
    s.total === 0
      ? 'Connected'
      : compact
        ? `${s.linked} of ${s.total} linked`
        : `${s.linked} of ${plural(s.total, 'device')} linked`;
  const text = [
    linked,
    s.suggested ? `${s.suggested} suggested` : null,
    s.zwaveCodes ? (compact ? `${s.zwaveCodes} Z-Wave` : plural(s.zwaveCodes, 'Z-Wave code')) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    text,
    attention: s.needsRepair ? `${s.needsRepair} ${s.needsRepair === 1 ? 'needs' : 'need'} repair` : null,
    hasAction: Boolean(s.needsRepair || s.suggested || s.zwaveCodes) || s.linked < s.total,
  };
}
