import { zwaveJsServerSummaryParts } from '@pairbasket/shared';
import { useMemo } from 'react';
import { useServerSettings, useZWaveJsServerSummary } from './queries.js';

export interface ZWaveJsServerStats {
  connected: boolean;
  loaded: boolean;
  fresh: number;
  summaryText: string | null;
  attention: string | null;
}

/**
 * Shared React hook reading Z-Wave JS UI's cached SmartStart summary and problem status,
 * mirroring `useHomeAssistantStats` for the dashboard strip, Settings › Integrations list,
 * and the Z-Wave JS UI page.
 */
export function useZWaveJsServerStats(): ZWaveJsServerStats {
  const { data: settings } = useServerSettings();
  const connected = Boolean(settings?.zwaveJsServer?.url);
  const summary = useZWaveJsServerSummary({ enabled: connected }).data;

  return useMemo(() => {
    if (!summary) return { connected, loaded: false, fresh: 0, summaryText: null, attention: null };
    const { text, attention } = zwaveJsServerSummaryParts(summary);
    return {
      connected,
      loaded: summary.newEntries !== null,
      fresh: summary.newEntries ?? 0,
      summaryText: text,
      attention,
    };
  }, [connected, summary]);
}
