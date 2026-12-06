import { plural, type HomeAssistantSmartStart } from '@pairbasket/shared';
import { Notice } from '../../Notice.js';

/**
 * On the matching screen, what Home Assistant's Z-Wave codes did for the matches. Home Assistant
 * keeps no pairing codes in its device list; it has a Z-Wave device's DSK only on Z-Wave JS's
 * SmartStart list, which holds the devices added by scanning their QR code, and lets only an
 * administrator read it. Nothing is shown when Home Assistant has no Z-Wave devices.
 */
export function SmartStartNote({ smartStart }: { smartStart: HomeAssistantSmartStart | undefined }) {
  if (!smartStart || smartStart.status === 'noZWave') return null;
  if (smartStart.status === 'notAdmin') {
    return (
      <Notice tone="warning">
        Z-Wave codes weren’t read from Home Assistant: its token isn’t an administrator’s, and only an administrator may
        read Z-Wave JS’s SmartStart list. Z-Wave devices are matched by name, model and area instead. To match them by
        code, connect with a token made by an administrator.
      </Notice>
    );
  }
  if (smartStart.status === 'failed') {
    return (
      <Notice tone="warning">
        Z-Wave codes couldn’t be read from Home Assistant’s SmartStart list, so Z-Wave devices are matched by name,
        model and area instead. Refresh to try again.
      </Notice>
    );
  }
  if (smartStart.codes === 0) {
    return (
      <p className="text-muted">
        Home Assistant has no Z-Wave codes to match by. It keeps a device’s code (its DSK) only when the device was
        added by scanning its SmartStart QR code, and none of yours were. Z-Wave devices are matched by name, model and
        area instead.
      </p>
    );
  }
  return (
    <p className="text-muted">
      Home Assistant has the Z-Wave code (DSK) of {plural(smartStart.codes, 'device')}: those added by scanning their
      SmartStart QR code. A device here with the same code is suggested first, and adding one to PairBasket fills its
      code in. Z-Wave devices added another way have no code in Home Assistant: scan theirs from the label.
    </p>
  );
}
