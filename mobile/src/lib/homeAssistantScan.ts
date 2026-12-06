import { HOME_ASSISTANT_SOURCE, type AppScanRequest, type UpdateDeviceInput } from '@pairbasket/shared';

/**
 * Scanning for a Home Assistant device, opened from the web app (`pairbasket://scan?ha=<id>…`,
 * see `appScanLink`): the device saved from the scan is linked to it, and starts with what Home
 * Assistant says about it. Plain functions, so the Scan tab and New device screen stay thin.
 */

/** The Scan tab's "Save device" parameters for the New device screen, with the request's details. */
export function newDeviceParams(
  code: { payload: string; protocol: string; suggestedName: string | null; manufacturer: string | null },
  request: AppScanRequest | null,
  photo: string | null
): Record<string, string> {
  return {
    payload: code.payload,
    protocol: code.protocol,
    // Home Assistant's name is the one the person gave it, so it wins over the sticker's product name.
    name: request?.name ?? code.suggestedName ?? '',
    manufacturer: request?.manufacturer ?? code.manufacturer ?? '',
    ...(request
      ? {
          ha: request.haDeviceId,
          ...(request.model ? { model: request.model } : {}),
          ...(request.area ? { area: request.area } : {}),
        }
      : {}),
    ...(photo ? { photo } : {}),
  };
}

/** The area here with Home Assistant's area's name, in any case, if there is one. */
export function areaIdNamed(
  areas: readonly { id: string; name: string }[],
  name: string | null | undefined
): string | null {
  const wanted = name?.trim().toLocaleLowerCase();
  if (!wanted) return null;
  return areas.find((a) => a.name.trim().toLocaleLowerCase() === wanted)?.id ?? null;
}

/** The change that links a device to a Home Assistant device. */
export const homeAssistantLink = (haDeviceId: string): UpdateDeviceInput => ({
  external: [{ source: HOME_ASSISTANT_SOURCE, id: haDeviceId }],
});

/** What to say when a device was saved but its link wasn't: another device has it, most likely. */
export function linkFailedMessage(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'EXTERNAL_ID_TAKEN'
    ? 'Another device here is already linked to that Home Assistant device.'
    : err instanceof Error && err.message
      ? err.message
      : 'Try linking it from Edit.';
}
