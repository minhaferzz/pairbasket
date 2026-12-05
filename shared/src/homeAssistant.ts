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
 * The change to send for a draft: `{}` to keep the link, `{ external: null }` to forget it, or the
 * Home Assistant link. Throws when what's typed isn't a Home Assistant device; an empty field
 * keeps the link.
 */
export function externalLinkChange(draft: ExternalLinkDraft): {
  external?: { source: string; id: string } | null;
} {
  if (draft.kind === 'forget') return { external: null };
  if (draft.kind === 'keep' || !draft.text.trim()) return {};
  const id = parseHomeAssistantDeviceId(draft.text);
  if (!id) throw new Error('That isn’t a Home Assistant device’s address or id.');
  return { external: { source: HOME_ASSISTANT_SOURCE, id } };
}
