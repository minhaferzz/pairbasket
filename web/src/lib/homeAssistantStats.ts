import {
  homeAssistantSummary,
  homeAssistantSummaryParts,
  type Area,
  type Device,
  type HomeAssistantSummary,
} from '@pairbasket/shared';
import { useMemo } from 'react';
import {
  useAreaList,
  useDeviceList,
  useHomeAssistantDevices,
  useHomeAssistantIgnored,
  useServerSettings,
} from './queries.js';

export interface HomeAssistantStats {
  connected: boolean;
  haLoaded: boolean;
  summary: HomeAssistantSummary;
  parts: ReturnType<typeof homeAssistantSummaryParts>;
}

/**
 * Shared React hook computing Home Assistant link progress and attention counts from the shared
 * `homeAssistantSummary` logic and the server's integration cache.
 */
export function useHomeAssistantStats(overrideDevices?: Device[], overrideAreas?: Area[]): HomeAssistantStats {
  const listDevices = useDeviceList();
  const listAreas = useAreaList();
  const devices = overrideDevices ?? listDevices;
  const areas = overrideAreas ?? listAreas;
  const { data: settings } = useServerSettings();
  const connected = Boolean(settings?.homeAssistant?.url && settings?.homeAssistant?.hasToken);
  const ignored = useHomeAssistantIgnored();
  const haDevices = useHomeAssistantDevices({ enabled: connected }).data?.devices ?? null;

  return useMemo(() => {
    const summary = homeAssistantSummary(devices, connected ? haDevices : null, areas, ignored);
    return {
      connected,
      haLoaded: connected && haDevices !== null,
      summary,
      parts: homeAssistantSummaryParts(summary),
    };
  }, [connected, devices, areas, haDevices, ignored]);
}
