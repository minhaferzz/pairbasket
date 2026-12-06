import type { HomeAssistantSmartStart } from '@pairbasket/shared';
import { Notice } from '../../Notice.js';

/**
 * Actionable warnings when Z-Wave SmartStart codes couldn't be read from Home Assistant.
 * Happy-path pending SmartStart counts are shown quietly in `MatchSummary`.
 */
export function SmartStartNote({ smartStart }: { smartStart: HomeAssistantSmartStart | undefined }) {
  if (!smartStart) return null;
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
  return null;
}
