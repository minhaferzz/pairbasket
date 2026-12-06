import { deviceTitle, homeAssistantFill, type Device, type HomeAssistantDevice } from '@pairbasket/shared';
import { useFillFromHomeAssistant, useLinkHomeAssistant } from './mutations.js';
import { useAreaList } from './queries.js';

/** An error's message, for a sentence that ends with it. */
const messageOf = (err: unknown) => (err instanceof Error && err.message) || 'something went wrong.';

/**
 * Links one device to a Home Assistant device, then fills the device's blanks from it (when
 * `fillBlanks` is on and Home Assistant's details are known). Answers with what to say, and
 * whether it's linked: a step that fails is said, not thrown, and leaves the device as it is.
 * `added` is for a device just saved: "Added Lamp, linked to…", rather than "Lamp is linked to…".
 */
export function useLinkOneToHomeAssistant() {
  const link = useLinkHomeAssistant();
  const fill = useFillFromHomeAssistant();
  const areas = useAreaList();

  const run = async (
    device: Device,
    haDeviceId: string,
    ha: HomeAssistantDevice | null,
    { added = false, fillBlanks = true }: { added?: boolean; fillBlanks?: boolean } = {}
  ): Promise<{ linked: boolean; message: string }> => {
    const title = deviceTitle(device);
    const notLinked = (why: string) => ({
      linked: false,
      message: added ? `Added ${title}. It couldn’t be linked: ${why}` : `${title} couldn’t be linked: ${why}`,
    });
    const result = await link
      .mutateAsync([{ deviceId: device.id, haDeviceId }])
      .catch((err: unknown) => ({ failed: messageOf(err) }));
    if ('failed' in result) return notLinked(result.failed);
    if (!result.linked) return notLinked('another device has that Home Assistant device.');

    const haName = `Home Assistant’s ${ha?.name || 'device'}`;
    const linkedMessage = added ? `Added ${title}, linked to ${haName}.` : `${title} is linked to ${haName}.`;
    // What the form filled in is already saved; this adds the rest, such as its serial number.
    const blanks = ha && fillBlanks ? homeAssistantFill(device, ha, areas) : null;
    if (blanks?.items.length) {
      const failed = await fill
        .mutateAsync([{ id: device.id, changes: blanks.changes }])
        .then(() => null)
        .catch((err: unknown) => messageOf(err));
      if (failed) return { linked: true, message: `${linkedMessage} Its blanks couldn’t be filled: ${failed}` };
    }
    return { linked: true, message: linkedMessage };
  };

  return { run, pending: link.isPending || fill.isPending };
}
