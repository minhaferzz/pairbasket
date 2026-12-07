import type { ExternalChange } from './schemas.js';

/**
 * Linking a device to its Home Assistant device. The link is the device's external id: this
 * source, and Home Assistant's device id, which stays the same when the device or its entities
 * are renamed (unlike an entity id such as `light.pantry`).
 */
export const HOME_ASSISTANT_SOURCE = 'homeassistant';

/** Home Assistant's device ids: 32 hex digits. */
const DEVICE_ID = /^[0-9a-f]{32}$/;

/**
 * The Home Assistant device id in what someone pasted: the id itself, or the address of the
 * device's page in Home Assistant (`…/config/devices/device/<id>`). Null when it's neither.
 */
export function parseHomeAssistantDeviceId(input: string): string | null {
  const text = input.trim();
  const fromPage = /\/config\/devices\/device\/([0-9a-fA-F]{32})(?:[/?#]|$)/.exec(text)?.[1];
  const id = (fromPage ?? text).toLowerCase();
  return DEVICE_ID.test(id) ? id : null;
}

/** What happens to a device's link when the form is saved. */
export type ExternalLinkDraft =
  | { kind: 'keep' }
  | { kind: 'forget' }
  /** Linking to a Home Assistant device: what's typed in the field, an id or its page's address. */
  | { kind: 'link'; text: string };

export const KEEP_LINK: ExternalLinkDraft = { kind: 'keep' };

/**
 * The changes to send when the form is saved: the Home Assistant link's draft, and the other
 * systems whose ids are to be forgotten. `{}` when nothing changes. Ids from systems not named
 * stay. Throws when what's typed isn't a Home Assistant device; an empty field keeps the link.
 */
export function externalLinkChange(
  draft: ExternalLinkDraft,
  forgetSources: readonly string[] = []
): { external?: ExternalChange[] } {
  const changes: ExternalChange[] = forgetSources
    .filter((source) => source !== HOME_ASSISTANT_SOURCE)
    .map((source) => ({ source, id: null }));
  if (draft.kind === 'forget') changes.push({ source: HOME_ASSISTANT_SOURCE, id: null });
  if (draft.kind === 'link' && draft.text.trim()) {
    const id = parseHomeAssistantDeviceId(draft.text);
    if (!id) throw new Error('That isn’t a Home Assistant device’s address or id.');
    changes.push({ source: HOME_ASSISTANT_SOURCE, id });
  }
  return changes.length ? { external: changes } : {};
}

/** A system's name as people read it: Home Assistant, the source as given, or "an import" for none. */
export function externalSourceLabel(source: string): string {
  return source === HOME_ASSISTANT_SOURCE ? 'Home Assistant' : source || 'an import';
}

/**
 * The short names people use for a system, where one is shorter than its name: Home Assistant is
 * HA. Only ones in common use: a system without one goes by its whole name.
 */
const SHORT_LABELS: Readonly<Record<string, string>> = { [HOME_ASSISTANT_SOURCE]: 'HA' };

/** A system's name for a small tag: its common short name (HA), else its whole name. */
export function externalSourceShortLabel(source: string): string {
  return SHORT_LABELS[source] ?? externalSourceLabel(source);
}

/** A device's page in Home Assistant, at its saved address. */
export function homeAssistantDevicePage(url: string, haDeviceId: string): string {
  return `${url}/config/devices/device/${encodeURIComponent(haDeviceId)}`;
}

/**
 * A Markdown card for a Home Assistant dashboard that opens one linked device's codes in
 * PairBasket at `origin`, titled with the device's name (brackets taken out, as they'd end the link).
 */
export function homeAssistantDashboardCard(origin: string, haDeviceId: string, deviceName?: string): string {
  const title = (deviceName || 'Pairing codes').replace(/[[\]]/g, '');
  return `type: markdown\ncontent: >-\n  [${title}](${origin}/#device/homeassistant/${haDeviceId})`;
}

/** A long id cut in the middle for a small space, keeping its first and last 8 characters. */
export function shortExternalId(id: string): string {
  return id.length > 20 ? `${id.slice(0, 8)}…${id.slice(-8)}` : id;
}
