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
 * Scanning a Home Assistant device's sticker in the phone app, from the web app's "not in
 * PairBasket yet" dialog: its Home Assistant device id, and what Home Assistant says about it,
 * to start the new device's form with. The app saves the device linked to that id.
 */
export interface AppScanRequest {
  haDeviceId: string;
  name: string | null;
  manufacturer: string | null;
  model: string | null;
  /** Its area's name in Home Assistant, matched to an area of the same name in the app. */
  area: string | null;
}

/** The phone app's Scan tab, which its `pairbasket://` scheme opens. */
export const APP_SCAN_URL = 'pairbasket://scan';

const APP_SCAN_TEXT = ['name', 'manufacturer', 'model', 'area'] as const;
/** The most of each detail read from a link: the longest its device field takes. */
const APP_SCAN_MAX = { name: 150, manufacturer: 120, model: 120, area: 120 } as const;

/** `pairbasket://scan?ha=<id>&name=…`: opens the phone app's scanner for this device. */
export function appScanLink(request: AppScanRequest): string {
  const parts = [`ha=${encodeURIComponent(request.haDeviceId)}`];
  for (const key of APP_SCAN_TEXT) {
    const value = request[key]?.trim();
    if (value) parts.push(`${key}=${encodeURIComponent(value)}`);
  }
  return `${APP_SCAN_URL}?${parts.join('&')}`;
}

/**
 * The request in an app link's parameters (as Expo Router gives them), or null when it has no
 * Home Assistant device id, or one that isn't one. Details are cut to their field's length.
 */
export function readAppScanRequest(
  params: Readonly<Record<string, string | string[] | undefined>>
): AppScanRequest | null {
  const read = (key: string) => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value)?.trim() || null;
  };
  const haDeviceId = read('ha')?.toLowerCase();
  if (!haDeviceId || !DEVICE_ID.test(haDeviceId)) return null;
  const detail = (key: (typeof APP_SCAN_TEXT)[number]) => read(key)?.slice(0, APP_SCAN_MAX[key]) ?? null;
  return {
    haDeviceId,
    name: detail('name'),
    manufacturer: detail('manufacturer'),
    model: detail('model'),
    area: detail('area'),
  };
}
